package expo.modules.t3agentnotifications

import expo.modules.t3nativecontrols.T3DpopKeys
import java.io.IOException
import java.util.UUID
import okhttp3.Call
import okhttp3.FormBody
import okhttp3.HttpUrl
import okhttp3.HttpUrl.Companion.toHttpUrl
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okio.ByteString.Companion.decodeBase64
import okio.ByteString.Companion.toByteString
import org.json.JSONObject

private const val ACCESS_TOKEN = "urn:ietf:params:oauth:token-type:access_token"

internal class DirectAuthorizationRejected : IOException()

// The boot receiver can reconnect without React Native. Only the public coordinates go on the wire.
internal class DirectProofKey(jwk: JSONObject) {
  private val privateKey = requireNotNull(jwk.getString("d").decodeBase64()).toByteArray()
  val publicHeader = encode(
    JSONObject().put("typ", "dpop+jwt").put("alg", "ES256").put(
      "jwk",
      JSONObject().put("kty", "EC").put("crv", "P-256")
        .put("x", jwk.getString("x")).put("y", jwk.getString("y"))
    ).toString().toByteArray()
  )

  private fun encode(bytes: ByteArray) = bytes.toByteString().base64Url().trimEnd('=')

  fun sign(method: String, url: HttpUrl, token: String? = null): String {
    val claims = JSONObject()
      .put("htm", method)
      .put("htu", url.newBuilder().query(null).fragment(null).build().toString())
      .put("jti", UUID.randomUUID().toString())
      .put("iat", System.currentTimeMillis() / 1000)
    if (token != null) {
      claims.put("ath", token.toByteArray().toByteString().sha256().base64Url().trimEnd('='))
    }
    val input = "$publicHeader.${encode(claims.toString().toByteArray())}"
    return "$input.${encode(T3DpopKeys.sign(privateKey, input.toByteArray()))}"
  }
}

internal class DirectNotificationHandshake(
  private val client: Call.Factory,
  private val route: JSONObject,
  private val key: DirectProofKey?
) {
  @Volatile private var canceled = false
  @Volatile private var call: Call? = null

  fun cancel() {
    canceled = true
    call?.cancel()
  }

  private fun send(request: Request.Builder, allowMissing: Boolean = false): JSONObject? {
    val next = client.newCall(
      request.header("x-t3-orchestration-protocol", route.getString("protocol")).build()
    )
    call = next
    if (canceled) throw IOException()
    return next.execute().use { response ->
      if (allowMissing && response.code == 404) return null
      if (response.code == 401 || response.code == 403) throw DirectAuthorizationRejected()
      if (!response.isSuccessful) throw IOException()
      JSONObject(response.body?.string().orEmpty())
    }
  }

  fun prepare(): Request {
    val base = route.getString("httpBaseUrl").toHttpUrl()
    val socket = Request.Builder().url(route.getString("wsBaseUrl")).build().url
    require(base.scheme == socket.scheme && base.host == socket.host && base.port == socket.port)
    val descriptor = send(Request.Builder().url(base.resolve("/.well-known/t3/environment")!!))
    if (descriptor?.optString("environmentId") != route.getString("environmentId")) {
      throw IOException()
    }
    val proof = if (route.has("dpopToken")) key ?: throw DirectAuthorizationRejected() else null
    var token = route.getString(if (proof == null) "bearerToken" else "dpopToken")

    fun renew() {
      val url = base.resolve("/oauth/token")!!
      val body = FormBody.Builder()
        .add("grant_type", "urn:ietf:params:oauth:grant-type:token-exchange")
        .add("subject_token_type", ACCESS_TOKEN).add("requested_token_type", ACCESS_TOKEN)
        .add("subject_token", token).build()
      val renewed = send(
        Request.Builder().url(url).header("DPoP", requireNotNull(proof).sign("POST", url)).post(body)
      )
      if (renewed?.optString("token_type") != "DPoP") throw DirectAuthorizationRejected()
      token = renewed.getString("access_token")
    }

    fun ticket(path: String, legacy: Boolean = false): String? {
      val url = base.resolve(path)!!
      val request = Request.Builder().url(url).post("".toRequestBody())
      if (proof == null) {
        request.header("Authorization", "Bearer $token")
      } else {
        request.header("Authorization", "DPoP $token").header("DPoP", proof.sign("POST", url, token))
      }
      return send(request, allowMissing = !legacy)?.getString("ticket")
    }

    fun issue() = ticket("/api/auth/websocket-ticket/rpc")
      ?: requireNotNull(ticket("/api/auth/websocket-ticket", legacy = true))

    val expired = proof != null && route.optLong("expiresAtEpochMs") <= System.currentTimeMillis() + 30_000
    if (expired) renew()
    val ticket = try {
      issue()
    } catch (rejected: DirectAuthorizationRejected) {
      if (proof == null || expired) throw rejected
      renew()
      issue()
    }
    val url = socket.newBuilder()
    if (socket.encodedPath == "/") url.encodedPath("/ws")
    if (proof != null) url.setQueryParameter("dpop", proof.sign("GET", url.build(), ticket))
    url.setQueryParameter("wsTicket", ticket)
      .setQueryParameter("orchestrationProtocol", route.getString("protocol"))
      .setQueryParameter("clientSurface", "mobile")
      .setQueryParameter("connectionMethod", "direct")
    return Request.Builder().url(url.build()).build()
  }
}
