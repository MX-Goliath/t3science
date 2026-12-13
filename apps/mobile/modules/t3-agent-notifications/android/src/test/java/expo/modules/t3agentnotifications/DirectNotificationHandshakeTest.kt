package expo.modules.t3agentnotifications

import expo.modules.t3nativecontrols.T3DpopKeys
import java.io.IOException
import okhttp3.OkHttpClient
import okhttp3.Protocol
import okhttp3.Request
import okhttp3.Response
import okhttp3.ResponseBody.Companion.toResponseBody
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.toByteString
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertThrows
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

@RunWith(RobolectricTestRunner::class)
@Config(sdk = [28])
class DirectNotificationHandshakeTest {
  private val route = JSONObject().put("environmentId", "host").put("protocol", "2")
    .put("httpBaseUrl", "https://host.example/").put("wsBaseUrl", "wss://host.example/")

  private fun client(reply: (Request) -> String?) = OkHttpClient.Builder().addInterceptor {
    val request = it.request()
    val body = reply(request)
    Response.Builder().request(request).protocol(Protocol.HTTP_1_1)
      .code(if (body == null) 404 else 200).message("Test").body(body.orEmpty().toResponseBody()).build()
  }.build()

  @Test
  fun existingBearerPairingsStillReachServersWithOnlyTheLegacyTicketEndpoint() {
    val client = client { request ->
      when (request.url.encodedPath) {
        "/.well-known/t3/environment" -> """{"environmentId":"host"}"""
        "/api/auth/websocket-ticket/rpc" -> null
        "/api/auth/websocket-ticket" -> {
          assertEquals("Bearer saved", request.header("Authorization"))
          """{"ticket":"legacy"}"""
        }
        else -> error("Unexpected endpoint")
      }
    }
    val upgrade = DirectNotificationHandshake(client, route.put("bearerToken", "saved"), null).prepare()
    assertEquals("legacy", upgrade.url.queryParameter("wsTicket"))
    assertNull(upgrade.url.queryParameter("dpop"))
    assertNull(upgrade.header("Authorization"))
  }

  @Test
  fun neverSendsCredentialsToAnAddressThatChangedHands() {
    val client = client { request ->
      assertEquals("/.well-known/t3/environment", request.url.encodedPath)
      assertNull(request.header("Authorization"))
      assertNull(request.header("DPoP"))
      """{"environmentId":"different"}"""
    }
    assertThrows(IOException::class.java) {
      DirectNotificationHandshake(client, route.put("bearerToken", "secret"), null).prepare()
    }
  }

  @Test
  fun renewsAPairedTokenAndBindsEachProofToItsOwnRequest() {
    val bytes = T3DpopKeys.generate()
    fun field(offset: Int) = bytes.toByteString(offset, 32).base64Url().trimEnd('=')
    val key = DirectProofKey(JSONObject().put("d", field(0)).put("x", field(33)).put("y", field(65)))
    fun checkProof(proof: String, method: String, path: String, token: String?) {
      val (header, payload) = proof.split(".")
      val jwk = JSONObject(header.decodeBase64()!!.utf8()).getJSONObject("jwk")
      assertFalse(jwk.has("d"))
      assertEquals(field(33), jwk.getString("x"))
      val claims = JSONObject(payload.decodeBase64()!!.utf8())
      assertEquals(method, claims.getString("htm"))
      assertEquals("https://host.example$path", claims.getString("htu"))
      assertEquals(
        token?.toByteArray()?.toByteString()?.sha256()?.base64Url()?.trimEnd('='),
        claims.opt("ath")
      )
    }
    val client = client { request ->
      when (val path = request.url.encodedPath) {
        "/.well-known/t3/environment" -> """{"environmentId":"host"}"""
        "/oauth/token" -> {
          checkProof(request.header("DPoP")!!, "POST", path, null)
          """{"access_token":"renewed","token_type":"DPoP","expires_in":3600}"""
        }
        "/api/auth/websocket-ticket/rpc" -> {
          assertEquals("DPoP renewed", request.header("Authorization"))
          checkProof(request.header("DPoP")!!, "POST", path, "renewed")
          """{"ticket":"socket-ticket"}"""
        }
        else -> error("Unexpected endpoint")
      }
    }
    route.put("dpopToken", "expired").put("expiresAtEpochMs", 0)
    val upgrade = DirectNotificationHandshake(client, route, key).prepare()
    assertEquals("socket-ticket", upgrade.url.queryParameter("wsTicket"))
    checkProof(upgrade.url.queryParameter("dpop")!!, "GET", "/ws", "socket-ticket")
    assertNull(upgrade.header("Authorization"))
  }
}
