package com.youdao.lobsterai

import android.content.Context
import androidx.compose.runtime.*
import kotlinx.coroutines.channels.Channel
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import org.json.JSONObject
import java.io.IOException
import java.util.UUID
import java.util.concurrent.TimeUnit

/** WorkBot's private endpoint uses independent desktop and mobile sessions.
 * Keep the mobile grant and paired history in this process only. */
internal class WorkBotConnection(
    private val endpoint: String = BuildConfig.WORKBOT_ORIGIN,
    private val http: OkHttpClient = OkHttpClient.Builder().followRedirects(false).followSslRedirects(false)
        .retryOnConnectionFailure(false).callTimeout(12, TimeUnit.SECONDS).build(),
) : ViewModel() {
    enum class Stage { LOGIN, PAIR, CHECK, TASKS }
    var stage by mutableStateOf(Stage.LOGIN)
        private set
    var devices by mutableStateOf(emptyList<RemoteDesktop>())
    internal var loadIdentity: ((String) -> RemoteMobileIdentity)? = null
    private var realtime: RemoteRealtime? = null
    private val invalidations = Channel<Unit>(Channel.CONFLATED)
    @Volatile private var credential = ""
    private var deviceName = "Android"
    private var pendingRequest = ""
    private var requestingDesktop = ""

    fun attach(context: Context) {
        if (realtime != null) return
        loadIdentity = RemoteMobileIdentityStore(context)::getOrCreate
        deviceName = android.os.Build.MODEL.take(80).ifBlank { "Android" }
        realtime = RemoteRealtime(context) { _, _, _, _ -> refresh() }
    }
    fun refresh() { invalidations.trySend(Unit) }
    override fun onCleared() { realtime?.stop(); invalidations.close() }
    var check by mutableStateOf("")
    var busy by mutableStateOf(false)
    var notice by mutableStateOf("")
    var online by mutableStateOf(false)
    var tasks by mutableStateOf(listOf<PhoneTask>())
    var selected by mutableStateOf("")
    var email by mutableStateOf("")
    var drafts = mutableStateMapOf<String, String>()
    var awaiting by mutableStateOf(false)
    var showConnection by mutableStateOf(false)
    @Volatile private var token = ""
    private var pairing = ""
    private var commandId = ""
    private var sentAt = 0L
    private fun now() = System.nanoTime() / 1_000_000L
    private var generation = 0
    private var polling: Job? = null
    private class Failure(val status: Int) : IOException()
    private suspend fun post(route: String, input: JSONObject): JSONObject {
        val cookie = token
        val builder = Request.Builder().url(endpoint + "/api/" + route)
            .header("Origin", endpoint.toHttpUrl().newBuilder().encodedPath("/").build().toString().trimEnd('/'))
            .header("X-WorkBot", "1")
            .apply { if (cookie.isNotEmpty()) header("Cookie", "wb_session=" + cookie) }
        if (route.startsWith("remote/") && credential.isNotEmpty())
            builder.header("X-Remote-Device-Credential", credential)
        val request = if (route == "remote/v1/devices" || route == "remote/v1/capabilities") builder.get().build()
            else builder.post(input.toString().toRequestBody("application/json".toMediaType())).build()
        val (body, grant) = withContext(Dispatchers.IO) {
            http.newCall(request).execute().use {
                if (!it.isSuccessful) throw Failure(it.code)
                JSONObject(it.body?.string() ?: "{}") to it.header("Set-Cookie")
            }
        }
        if (route == "login") {
            token = Regex("^wb_session=([A-Za-z0-9_-]{43});").find(grant.orEmpty())?.groupValues?.get(1)
                ?: throw Failure(401)
        }
        return body
    }
    private suspend fun action(name: String, data: JSONObject = JSONObject()): JSONObject {
        val route = when (name) {
            "send" -> "commands"
            "leave" -> "grants/revoke"
            "status" -> "sessions/status"
            else -> error("Unsupported action")
        }
        return post("remote/v1/$route", data.put("pairing", pairing))
    }

    private suspend fun register() {
        val caps = post("remote/v1/capabilities", JSONObject())
        require(caps.getBoolean("enabled") && caps.getJSONArray("protocolVersions").getInt(0) == 1)
        val subject = endpoint + "|" + email.trim().lowercase()
        val identity = withContext(Dispatchers.IO) {
            loadIdentity?.invoke(subject) ?: error("Android identity store unavailable")
        }
        val data = post("remote/v1/devices/register", JSONObject().apply {
            put("installationId", identity.installationId)
            put("deviceKey", identity.deviceKey)
            put("kind", "mobile"); put("name", deviceName); put("platform", "android")
            put("appVersion", BuildConfig.VERSION_NAME); put("protocolVersion", 1)
        })
        credential = data.getString("deviceId") + "." + identity.deviceKey
        val device = credential
        realtime?.startWithTicket {
            runBlocking {
                check(credential == device)
                val ticket = post("remote/v1/connection-tickets", JSONObject().put("protocolVersion", 1).put("projectionVersion", 4))
                val url = java.net.URI(ticket.getString("wsUrl"))
                val site = java.net.URI(endpoint)
                require(credential == device && url.scheme == "wss" && url.rawAuthority == site.rawAuthority &&
                    url.path == site.path + "/api/remote/v1/ws" && url.rawQuery.orEmpty().matches(Regex("ticket=[a-zA-Z0-9_-]{43}")) &&
                    url.fragment == null && ticket.getInt("protocolVersion") == 1)
                url.toString()
            }
        }
    }

    private fun reset(logout: Boolean) {
        generation++
        polling?.cancel()
        if (logout) { token = ""; email = "" }
        stage = if (logout) Stage.LOGIN else Stage.PAIR
        realtime?.stop()
        credential = ""; devices = emptyList(); pendingRequest = ""; requestingDesktop = ""
        pairing = ""; check = ""; selected = ""; commandId = ""
        busy = false; online = false; awaiting = false; showConnection = false
        drafts.clear(); tasks = emptyList()
    }
    private fun failure(error: Exception) {
        if (error is CancellationException) throw error
        notice = when ((error as? Failure)?.status) {
            401 -> if (stage == Stage.LOGIN) "邮箱或密码错误，请重新输入。" else {
                reset(true); "登录已失效，请重新登录。"
            }
            403 -> "请使用个人 WorkBot 账号，并在电脑端允许本次连接。"
            404 -> "电脑已离线或已关闭连接，请刷新列表。"
            409 -> "电脑暂时忙碌，请稍后重试。"
            410 -> { reset(false)
                observe()
                "连接已结束，请重新选择电脑。" }
            429 -> "操作频繁或已达本次连接上限，请稍后再试。"
            else -> "连接失败，请检查网络和电脑端状态。"
        }
    }
    private fun runAction(block: suspend () -> Unit) {
        if (busy) return
        busy = true; notice = ""
        val epoch = generation
        polling?.cancel()
        viewModelScope.launch {
            try { block() } catch (e: Exception) { failure(e) }
            finally {
                if (epoch == generation) {
                    busy = false
                    if (stage != Stage.LOGIN) observe()
                }
            }
        }
    }
    fun login(password: String) = runAction {
        post("login", JSONObject().put("email", email.trim()).put("password", password))
        stage = Stage.PAIR
    }
    fun pair(desktop: RemoteDesktop) = runAction {
        require(stage == Stage.PAIR && desktop in devices && desktop.isOnline && desktop.remoteEnabled)
        if (requestingDesktop != desktop.id || pendingRequest.isEmpty()) {
            pendingRequest = UUID.randomUUID().toString()
            requestingDesktop = desktop.id
        }
        val data = post("remote/v1/devices/${desktop.id}/access-requests", JSONObject()
            .put("requestId", pendingRequest)
            .put("permissions", org.json.JSONArray().put("sessions:read").put("sessions:control")))
        check(data.getString("requestId") == pendingRequest)
        pairing = pendingRequest; check = data.getString("check")
        stage = Stage.CHECK
    }
    fun leave(logout: Boolean = false) = runAction {
        if (pairing.isNotEmpty()) {
            try { action("leave") } catch (e: Failure) { if (e.status != 410 && !logout) throw e }
            catch (e: IOException) { if (!logout) throw e }
        }
        if (logout) {
            try { post("logout", JSONObject()) } catch (_: IOException) { notice = "本机已退出，请在电脑端确认断开。" }
        }
        reset(logout)
        if (!logout) observe()
    }

    fun send() {
        val draft = drafts[selected]?.trim().orEmpty()
        if (!online || busy || awaiting || draft.isEmpty() || draft.length > 2400 || stage != Stage.TASKS) return
        val command = UUID.randomUUID().toString()
        val request = JSONObject().put("id", command).put("task", selected).put("prompt", draft)
        runAction {
            commandId = command; awaiting = true; sentAt = now()
            try { action("send", request) }
            catch (e: Failure) { awaiting = false; throw e }
            catch (_: IOException) { notice = "正在确认是否送达，请勿重复发送。" }
        }
    }
    private fun observe() {
        polling = viewModelScope.launch {
            while (isActive && stage != Stage.LOGIN) {
                try {
                    if (stage == Stage.PAIR) {
                        if (credential.isEmpty()) register()
                        val items = post("remote/v1/devices", JSONObject()).getJSONArray("items")
                        devices = List(items.length()) { readRemoteDesktop(items.getJSONObject(it)) }
                        withTimeoutOrNull(12000L) { invalidations.receive() }
                        continue
                    }
                    val state = action("status")
                    if (notice == "连接失败，请检查网络和电脑端状态。") notice = ""
                    if (state.getString("pairing") != pairing) throw Failure(410)
                    if (state.optBoolean("approved")) {
                        online = state.optBoolean("online")
                        val items = state.getJSONArray("tasks")
                        tasks = List(items.length()) { PhoneTask.read(items.getJSONObject(it)) }
                        stage = Stage.TASKS
                        val receipt = state.optJSONObject("receipt")
                        if (awaiting && receipt?.optString("id") == commandId) {
                            val id = receipt.optString("task")
                            awaiting = false
                            if (id.isNotBlank()) {
                                drafts.remove(selected); selected = id; notice = ""
                            } else notice = "任务未启动，请在电脑上检查工作目录、权限和模型。"
                        } else if (awaiting && !state.has("pending") && now() - sentAt > 20000) {
                            awaiting = false; notice = "未确认送达，请先核对电脑端任务记录。"
                        }
                        if (tasks.none { it.id == selected }) selected = ""
                    }
                } catch (e: Exception) {
                    online = false; failure(e)
                }
                withTimeoutOrNull(if (awaiting || stage == Stage.CHECK) 2400L else 12000L) { invalidations.receive() }
            }
        }
    }
}

internal data class PhoneTask(val summary: RemoteSessionSummary, val messages: List<RemoteMessageItem>) {
    val id get() = summary.id
    val running get() = summary.runStatus == "running"

    companion object {
        fun read(data: JSONObject): PhoneTask {
            val id = data.getString("id")
            val entries = data.getJSONArray("messages")
            val messages = List(entries.length()) { n ->
                val part = entries.getJSONObject(n)
                val role = part.getString("role")
                val text = part.getString("text")
                RemoteMessageItem("$id-$n", n.toString(), "1", role, text, false,
                    blocks = listOf(RemoteContentBlock(if (role == "user") "text" else "markdown", text, null)))
            }
            return PhoneTask(RemoteSessionSummary(id, "workbot", "WorkBot", data.getString("title"),
                messages.lastOrNull()?.body.orEmpty(), "", data.getString("status")), messages)
        }
    }
}
