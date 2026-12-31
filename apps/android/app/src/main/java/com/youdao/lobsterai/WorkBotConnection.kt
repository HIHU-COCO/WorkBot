package com.youdao.lobsterai

import androidx.compose.runtime.*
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
    var code by mutableStateOf("")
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
    private var token = ""
    private var pairing = ""
    private var commandId = ""
    private var sentAt = 0L
    private fun now() = System.nanoTime() / 1_000_000L
    private var generation = 0
    private var polling: Job? = null
    private class Failure(val status: Int) : IOException()
    private suspend fun post(route: String, input: JSONObject): JSONObject {
        val cookie = token
        val request = Request.Builder().url(endpoint + "/api/" + route)
            .header("Origin", endpoint.toHttpUrl().newBuilder().encodedPath("/").build().toString().trimEnd('/'))
            .header("X-WorkBot", "1")
            .apply { if (cookie.isNotEmpty()) header("Cookie", "wb_session=" + cookie) }
            .post(input.toString().toRequestBody("application/json".toMediaType())).build()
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
    private suspend fun action(name: String, data: JSONObject = JSONObject()) =
        post("mobile/phone", data.put("action", name).put("pairing", pairing))

    fun receive(raw: String?) {
        val value = Regex("workbot://pair/([0-9]{8})").matchEntire(raw.orEmpty())?.groupValues?.get(1) ?: return
        if (stage == Stage.LOGIN || stage == Stage.PAIR) { code = value; notice = "" }
        else showConnection = true
    }

    private fun reset(logout: Boolean) {
        generation++
        polling?.cancel()
        if (logout) { token = ""; email = "" }
        stage = if (logout) Stage.LOGIN else Stage.PAIR
        code = ""; pairing = ""; check = ""; selected = ""; commandId = ""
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
            404 -> "配对码已过期或两端账号不一致。"
            409 -> "电脑暂时忙碌，请稍后重试。"
            410 -> { reset(false); "连接已结束，请在电脑端重新获取配对码。" }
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
                    if (pairing.isNotEmpty()) observe()
                }
            }
        }
    }
    fun login(password: String) = runAction {
        post("login", JSONObject().put("email", email.trim()).put("password", password))
        stage = Stage.PAIR
        if (code.length == 8) join()
    }
    private suspend fun join() {
        val data = action("join", JSONObject().put("code", code))
        pairing = data.getString("pairing"); check = data.getString("check")
        code = ""; stage = Stage.CHECK
    }
    fun pair() = runAction { join() }
    fun leave(logout: Boolean = false) = runAction {
        if (pairing.isNotEmpty()) {
            try { action("leave") } catch (e: Failure) { if (e.status != 410 && !logout) throw e }
            catch (e: IOException) { if (!logout) throw e }
        }
        if (logout) {
            try { post("logout", JSONObject()) } catch (_: IOException) { notice = "本机已退出，请在电脑端确认断开。" }
        }
        reset(logout)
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
            while (isActive && pairing.isNotEmpty()) {
                try {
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
                delay(if (awaiting || stage == Stage.CHECK) 1400 else 2700)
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
