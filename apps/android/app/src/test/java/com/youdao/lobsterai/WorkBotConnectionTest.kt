package com.youdao.lobsterai

import kotlinx.coroutines.*
import kotlinx.coroutines.test.resetMain
import kotlinx.coroutines.test.setMain
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.Buffer
import org.json.JSONObject
import org.junit.Assert.*
import org.junit.Test
import java.util.concurrent.atomic.AtomicInteger

@OptIn(ExperimentalCoroutinesApi::class)
class WorkBotConnectionTest {
    @Test fun onlyRecognizedLinksCanPrefillThePairingCode() {
        val link = WorkBotConnection()
        for (value in listOf("https://invalid", "workbot://pair/1234567", "workbot://pair/12345678?key=x"))
            link.receive(value)
        assertEquals("", link.code)
        link.receive("workbot://pair/12345678")
        assertEquals("12345678", link.code)
        assertEquals(WorkBotConnection.Stage.LOGIN, link.stage)
    }

    @Test fun nativeLoginPairConfirmStartContinueAndDisconnect() = runBlocking {
        val sends = AtomicInteger()
        var receipt = ""
        val grant = "z".repeat(43)
        val client = OkHttpClient.Builder().addInterceptor { chain ->
            val request = chain.request()
            val call = JSONObject(Buffer().also { request.body!!.writeTo(it) }.readUtf8())
            val reply = Response.Builder().request(request).protocol(Protocol.HTTP_1_1).code(200).message("OK")
            assertEquals("https://portal.invalid", request.header("Origin"))
            if (request.url.encodedPath.endsWith("/login")) {
                assertNull(request.header("Cookie"))
                reply.header("Set-Cookie", "wb_session=$grant; Secure; HttpOnly")
            } else assertEquals("wb_session=$grant", request.header("Cookie"))
            val body = when (call.optString("action")) {
                "join" -> {
                    assertEquals("12345678", call.getString("code"))
                    """{"check":"1234","pairing":"pair"}"""
                }
                "status" -> {
                    assertEquals("pair", call.getString("pairing"))
                    val tasks = if (receipt.isEmpty()) "[]" else
                        """[{"id":"s","title":"test","status":"completed","messages":[{"role":"assistant","text":"hello"}]}]"""
                    """{"pairing":"pair","online":true,"approved":true,"tasks":$tasks,"receipt":{"id":"$receipt","task":"s"}}"""
                }
                "send" -> {
                    assertEquals(if (sends.getAndIncrement() == 0) "" else "s", call.getString("task"))
                    receipt = call.getString("id")
                    "{}"
                }
                else -> "{}"
            }
            reply.body(body.toResponseBody()).build()
        }.build()
        val link = WorkBotConnection("https://portal.invalid/workbot", client)
        Dispatchers.setMain(Dispatchers.Unconfined)
        suspend fun waitFor(done: () -> Boolean) = withTimeout(6000) { while (!done()) delay(20) }
        try {
            link.receive("workbot://pair/12345678")
            link.email = "qa@example.test"
            link.login("fixture")
            waitFor { link.stage == WorkBotConnection.Stage.TASKS }
            assertEquals("1234", link.check)
            repeat(2) {
                link.drafts[link.selected] = "test"
                link.send()
                waitFor { !link.awaiting && !link.busy }
                assertEquals("s", link.selected)
                assertEquals("hello", link.tasks.single().messages.single().body)
            }
            assertEquals(2, sends.get())
            link.leave(true)
            waitFor { link.stage == WorkBotConnection.Stage.LOGIN }
            assertTrue(link.tasks.isEmpty())
            assertTrue(link.email.isEmpty())
        } finally { Dispatchers.resetMain() }
    }
}
