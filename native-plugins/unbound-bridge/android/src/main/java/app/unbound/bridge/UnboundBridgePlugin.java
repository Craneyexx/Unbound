package app.unbound.bridge;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyInfo;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import androidx.activity.result.ActivityResult;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.ActivityCallback;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.ByteBuffer;
import java.nio.CharBuffer;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.CodingErrorAction;
import java.nio.charset.StandardCharsets;
import java.security.KeyStore;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.GCMParameterSpec;
import okhttp3.Call;
import okhttp3.MediaType;
import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.RequestBody;
import okhttp3.Response;
import okhttp3.ResponseBody;
import org.json.JSONObject;

@CapacitorPlugin(name = "UnboundBridge")
public class UnboundBridgePlugin extends Plugin {
    private static final String KEYSTORE_PROVIDER = "AndroidKeyStore";
    private static final String KEY_ALIAS = "app.unbound.story.vault.master";
    private static final String PREFS_NAME = "app.unbound.story.vault.prefs";
    private static final String AES_GCM_TRANSFORMATION = "AES/GCM/NoPadding";
    private static final int GCM_IV_LENGTH = 12;
    private static final int GCM_TAG_BITS = 128;

    private final ExecutorService executor = Executors.newCachedThreadPool();
    private final ConcurrentHashMap<String, ActiveStream> activeStreams = new ConcurrentHashMap<>();
    private final OkHttpClient baseHttpClient = new OkHttpClient.Builder()
        .followRedirects(false)
        .followSslRedirects(false)
        .retryOnConnectionFailure(false)
        .connectionPool(new okhttp3.ConnectionPool(4, 2, TimeUnit.SECONDS))
        .build();

    private static final class ActiveStream {
        final AtomicBoolean cancelled = new AtomicBoolean(false);
        final AtomicBoolean finished = new AtomicBoolean(false);
        volatile Call call;
        volatile Future<?> future;
    }

    @Override
    protected void handleOnDestroy() {
        for (Map.Entry<String, ActiveStream> entry : activeStreams.entrySet()) {
            ActiveStream stream = activeStreams.remove(entry.getKey());
            if (stream != null) {
                stream.finished.set(true);
                cancelStream(stream);
            }
        }
        executor.shutdownNow();
        super.handleOnDestroy();
    }

    private void emitDoneOnce(String streamId, ActiveStream stream) {
        if (stream.finished.compareAndSet(false, true)) {
            JSObject doneEvent = new JSObject();
            doneEvent.put("streamId", streamId);
            notifyListeners("streamDone", doneEvent);
        }
    }

    private void emitErrorOnce(String streamId, ActiveStream stream, String message) {
        if (stream.finished.compareAndSet(false, true)) {
            JSObject errorEvent = new JSObject();
            errorEvent.put("streamId", streamId);
            errorEvent.put("message", message);
            notifyListeners("streamError", errorEvent);
        }
    }

    private static boolean isValidExportName(String name) {
        if (name == null || name.isEmpty() || ".".equals(name) || "..".equals(name)) {
            return false;
        }
        for (int i = 0; i < name.length(); i++) {
            char c = name.charAt(i);
            if (c == '/' || c == '\\' || c == ':' || c == '\0' || c < 0x20) {
                return false;
            }
        }
        return true;
    }

    @PluginMethod
    public void exportCopy(PluginCall call) {
        String token = call.getString("token", "");
        String name = call.getString("name", "");
        if (!token.matches("[0-9a-f]{32}") || !isValidExportName(name)) {
            call.reject("Invalid export");
            return;
        }
        Intent intent = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType(call.getString("mime", "application/octet-stream"));
        intent.putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(call, intent, "saveDocument");
        } catch (Exception ex) {
            call.reject("Document picker unavailable");
        }
    }

    private OutputStream openExportOutputStream(Uri uri) throws Exception {
        try {
            OutputStream out = getContext().getContentResolver().openOutputStream(uri, "wt");
            if (out != null) return out;
        } catch (Exception ignored) {
            // Some OEM SAF providers reject "wt"; fall back to "w".
        }
        OutputStream fallback = getContext().getContentResolver().openOutputStream(uri, "w");
        if (fallback == null) {
            throw new java.io.IOException("Unable to open output stream");
        }
        return fallback;
    }

    @ActivityCallback
    private void saveDocument(PluginCall call, ActivityResult result) {
        if (call == null) return;
        JSObject receipt = new JSObject();
        if (result.getResultCode() != android.app.Activity.RESULT_OK || result.getData() == null
                || result.getData().getData() == null) {
            receipt.put("saved", false);
            call.resolve(receipt);
            return;
        }
        Uri targetUri = result.getData().getData();
        File source = new File(getContext().getCacheDir(), "unbound-export-" + call.getString("token"));
        executor.execute(() -> {
            try (InputStream in = new FileInputStream(source);
                 OutputStream out = openExportOutputStream(targetUri)) {
                byte[] block = new byte[65536];
                int n;
                while ((n = in.read(block)) >= 0) out.write(block, 0, n);
                out.flush();
            } catch (Exception e) {
                call.reject("Cannot write export");
                return;
            }
            receipt.put("saved", true);
            call.resolve(receipt);
        });
    }

    @PluginMethod
    public void startStream(PluginCall call) {
        String streamId = call.getString("streamId");
        String urlString = call.getString("url");
        if (streamId == null || streamId.isEmpty()) {
            call.reject("Missing streamId");
            return;
        }
        if (urlString == null || urlString.isEmpty()) {
            call.reject("Missing url");
            return;
        }
        try {
            URL parsed = new URL(urlString);
            String protocol = parsed.getProtocol() != null ? parsed.getProtocol().toLowerCase() : "";
            if ((!"http".equals(protocol) && !"https".equals(protocol))
                    || parsed.getHost() == null || parsed.getHost().isEmpty()
                    || parsed.getUserInfo() != null) {
                call.reject("Invalid url");
                return;
            }
        } catch (Exception ex) {
            call.reject("Invalid url");
            return;
        }

        String method = call.getString("method", "GET").toUpperCase();
        JSObject headers = call.getObject("headers", new JSObject());
        String body = call.getString("body");
        boolean requestBase64 = "base64".equalsIgnoreCase(call.getString("requestEncoding", "utf8"));
        boolean encodeBase64 = "base64".equalsIgnoreCase(call.getString("responseEncoding", "utf8"));
        Integer timeoutMsObj = call.getInt("timeoutMs", 300000);
        int timeoutMs = Math.max(5000, timeoutMsObj != null ? timeoutMsObj : 300000);

        ActiveStream stream = new ActiveStream();
        if (activeStreams.putIfAbsent(streamId, stream) != null) {
            call.reject("Duplicate stream");
            return;
        }

        stream.future = executor.submit(() -> runStream(streamId, urlString, method, headers, body, requestBase64, encodeBase64, timeoutMs, stream));

        JSObject result = new JSObject();
        result.put("streamId", streamId);
        call.resolve(result);
    }

    @PluginMethod
    public void abortStream(PluginCall call) {
        String streamId = call.getString("streamId");
        if (streamId != null && !streamId.isEmpty()) {
            ActiveStream stream = activeStreams.remove(streamId);
            if (stream != null) {
                cancelStream(stream);
                emitDoneOnce(streamId, stream);
            }
        }
        call.resolve();
    }

    private void cancelStream(ActiveStream stream) {
        stream.cancelled.set(true);
        Call httpCall = stream.call;
        if (httpCall != null) {
            try {
                httpCall.cancel();
            } catch (Exception ignored) {
            }
        }
        Future<?> future = stream.future;
        if (future != null) {
            future.cancel(true);
        }
    }

    private static final String VAULT_REF_PREFIX = "__UB_VAULT_REF__";
    private static final String VAULT_REF_SUFFIX = "__";
    private static final Pattern VAULT_REF_PATTERN = Pattern.compile("__UB_VAULT_REF__([A-Za-z0-9_.:-]+)__");

    private static final class DecodedVaultRecord {
        final String value;
        final String allowedOrigin;

        DecodedVaultRecord(String value, String allowedOrigin) {
            this.value = value;
            this.allowedOrigin = allowedOrigin;
        }
    }

    private static String normalizeOrigin(String urlOrOrigin) {
        if (urlOrOrigin == null) return null;
        String trimmed = urlOrOrigin.trim();
        if (trimmed.isEmpty()) return null;
        try {
            return normalizeOrigin(new URL(trimmed));
        } catch (Exception ignored) {
            return null;
        }
    }

    private static String normalizeOrigin(URL url) {
        if (url == null) return null;
        String protocol = url.getProtocol() != null ? url.getProtocol().toLowerCase() : "";
        if (!"http".equals(protocol) && !"https".equals(protocol)) return null;
        String host = url.getHost() != null ? url.getHost().toLowerCase() : "";
        if (host.isEmpty()) return null;
        int port = url.getPort();
        boolean isDefault = port == -1
            || ("http".equals(protocol) && port == 80)
            || ("https".equals(protocol) && port == 443);
        return isDefault ? (protocol + "://" + host) : (protocol + "://" + host + ":" + port);
    }

    private static String encodeVaultRecord(String value, String allowedOrigin) {
        try {
            JSONObject obj = new JSONObject();
            obj.put("v", 1);
            obj.put("s", value);
            String normOrigin = normalizeOrigin(allowedOrigin);
            obj.put("o", normOrigin != null ? normOrigin : JSONObject.NULL);
            return obj.toString();
        } catch (Exception ex) {
            return value;
        }
    }

    private static DecodedVaultRecord decodeVaultRecord(String raw) {
        if (raw == null) return null;
        String trimmed = raw.trim();
        if (trimmed.startsWith("{") && trimmed.endsWith("}")) {
            try {
                JSONObject obj = new JSONObject(trimmed);
                if (obj.optInt("v", 0) == 1 && obj.has("s") && !obj.isNull("s")) {
                    String secret = obj.getString("s");
                    String origin = obj.isNull("o") ? null : normalizeOrigin(obj.optString("o", null));
                    return new DecodedVaultRecord(secret, origin);
                }
            } catch (Exception ignored) {
                // Fall back to legacy plain string record.
            }
        }
        return new DecodedVaultRecord(raw, null);
    }

    private static boolean isAuthHeaderName(String name) {
        if (name == null) return false;
        String lower = name.toLowerCase();
        return "authorization".equals(lower) || "x-goog-api-key".equals(lower) || "x-api-key".equals(lower);
    }

    private String resolveHeaderVaultRefs(String headerName, String headerValue, URL targetUrl) throws Exception {
        if (!isAuthHeaderName(headerName) || headerValue == null || !headerValue.contains(VAULT_REF_PREFIX)) {
            return headerValue;
        }
        String targetOrigin = normalizeOrigin(targetUrl);
        Matcher matcher = VAULT_REF_PATTERN.matcher(headerValue);
        StringBuffer out = new StringBuffer();
        while (matcher.find()) {
            String slot = matcher.group(1);
            String raw = decryptRawSecret(slot);
            if (raw == null) {
                throw new SecurityException("Blocked: unknown credential reference");
            }
            DecodedVaultRecord record = decodeVaultRecord(raw);
            if (record == null) {
                throw new SecurityException("Blocked: unknown credential reference");
            }
            if (record.allowedOrigin != null && !record.allowedOrigin.isEmpty()
                    && !record.allowedOrigin.equals(targetOrigin)) {
                throw new SecurityException("Blocked: credential origin mismatch");
            }
            matcher.appendReplacement(out, Matcher.quoteReplacement(record.value));
        }
        matcher.appendTail(out);
        return out.toString();
    }

    private void runStream(
        String streamId,
        String urlString,
        String method,
        JSObject headers,
        String body,
        boolean requestBase64,
        boolean encodeBase64,
        int timeoutMs,
        ActiveStream stream
    ) {
        if (stream.cancelled.get()) {
            activeStreams.remove(streamId, stream);
            emitDoneOnce(streamId, stream);
            return;
        }
        Response response = null;
        try {
            URL url = new URL(urlString);
            Request.Builder reqBuilder = new Request.Builder().url(url);

            boolean hasAcceptEncoding = false;
            String contentType = null;
            Iterator<String> headerKeys = headers.keys();
            while (headerKeys.hasNext()) {
                String key = headerKeys.next();
                String value = headers.getString(key);
                if (value != null) {
                    if ("accept-encoding".equalsIgnoreCase(key)) {
                        hasAcceptEncoding = true;
                    }
                    if ("content-type".equalsIgnoreCase(key)) {
                        contentType = value;
                    }
                    String resolvedValue;
                    try {
                        resolvedValue = resolveHeaderVaultRefs(key, value, url);
                    } catch (SecurityException secEx) {
                        emitErrorOnce(streamId, stream, secEx.getMessage());
                        return;
                    }
                    reqBuilder.header(key, resolvedValue);
                }
            }
            if (!hasAcceptEncoding) {
                reqBuilder.header("Accept-Encoding", "identity");
            }

            boolean requiresBody = "POST".equals(method) || "PUT".equals(method) || "PATCH".equals(method);
            boolean forbidsBody = "GET".equals(method) || "HEAD".equals(method);
            MediaType mediaType = contentType != null ? MediaType.parse(contentType) : null;
            RequestBody requestBody = null;
            if (!forbidsBody && body != null) {
                byte[] bodyBytes = requestBase64
                    ? Base64.decode(body, Base64.DEFAULT)
                    : body.getBytes(StandardCharsets.UTF_8);
                requestBody = RequestBody.create(bodyBytes, mediaType);
            } else if (requiresBody) {
                requestBody = RequestBody.create(new byte[0], mediaType);
            }
            reqBuilder.method(method, requestBody);

            OkHttpClient client = baseHttpClient.newBuilder()
                .connectTimeout(Math.min(timeoutMs, 30000), TimeUnit.MILLISECONDS)
                .readTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .writeTimeout(timeoutMs, TimeUnit.MILLISECONDS)
                .callTimeout(0, TimeUnit.MILLISECONDS)
                .build();

            Call httpCall = client.newCall(reqBuilder.build());
            stream.call = httpCall;
            if (stream.cancelled.get()) {
                httpCall.cancel();
                emitDoneOnce(streamId, stream);
                return;
            }

            response = httpCall.execute();
            int status = response.code();
            JSObject respHeaders = new JSObject();
            for (String name : response.headers().names()) {
                List<String> values = response.headers().values(name);
                if (!values.isEmpty()) {
                    respHeaders.put(name.toLowerCase(), String.join(", ", values));
                }
            }

            if (!stream.cancelled.get() && !stream.finished.get()) {
                JSObject openEvent = new JSObject();
                openEvent.put("streamId", streamId);
                openEvent.put("status", status);
                openEvent.put("headers", respHeaders);
                notifyListeners("streamOpen", openEvent);
            }

            ResponseBody respBody = response.body();
            InputStream inputStream = (!"HEAD".equals(method) && respBody != null)
                ? respBody.byteStream()
                : null;

            if (inputStream != null && encodeBase64) {
                byte[] readBuf = new byte[12288];
                byte[] carry = new byte[2];
                int carryLen = 0;
                try (InputStream in = inputStream) {
                    int n;
                    while (!stream.cancelled.get() && (n = in.read(readBuf)) != -1) {
                        if (n == 0) continue;
                        int total = carryLen + n;
                        int usable = (total / 3) * 3;
                        if (usable > 0 && !stream.cancelled.get() && !stream.finished.get()) {
                            byte[] aligned = new byte[usable];
                            if (carryLen > 0) {
                                System.arraycopy(carry, 0, aligned, 0, carryLen);
                            }
                            System.arraycopy(readBuf, 0, aligned, carryLen, usable - carryLen);
                            JSObject chunkEvent = new JSObject();
                            chunkEvent.put("streamId", streamId);
                            chunkEvent.put("chunk", Base64.encodeToString(aligned, Base64.NO_WRAP));
                            notifyListeners("streamChunk", chunkEvent);
                        }
                        int rem = total - usable;
                        if (rem > 0) {
                            int srcOffset = Math.max(0, usable - carryLen);
                            if (usable == 0) {
                                System.arraycopy(readBuf, 0, carry, carryLen, n);
                                carryLen = total;
                            } else {
                                System.arraycopy(readBuf, srcOffset, carry, 0, rem);
                                carryLen = rem;
                            }
                        } else {
                            carryLen = 0;
                        }
                    }
                    if (carryLen > 0 && !stream.cancelled.get() && !stream.finished.get()) {
                        JSObject tailEvent = new JSObject();
                        tailEvent.put("streamId", streamId);
                        tailEvent.put("chunk", Base64.encodeToString(carry, 0, carryLen, Base64.NO_WRAP));
                        notifyListeners("streamChunk", tailEvent);
                    }
                }
            } else if (inputStream != null) {
                CharsetDecoder decoder = StandardCharsets.UTF_8.newDecoder()
                    .onMalformedInput(CodingErrorAction.REPLACE)
                    .onUnmappableCharacter(CodingErrorAction.REPLACE);
                byte[] readBuf = new byte[4096];
                ByteBuffer carry = ByteBuffer.allocate(8192);
                CharBuffer outChars = CharBuffer.allocate(8192);

                try (InputStream in = inputStream) {
                    int n;
                    while (!stream.cancelled.get() && (n = in.read(readBuf)) != -1) {
                        if (n == 0) continue;
                        if (carry.remaining() < n) {
                            ByteBuffer expanded = ByteBuffer.allocate(carry.position() + n + 1024);
                            carry.flip();
                            expanded.put(carry);
                            carry = expanded;
                        }
                        carry.put(readBuf, 0, n);
                        carry.flip();

                        StringBuilder chunkText = new StringBuilder();
                        while (carry.hasRemaining()) {
                            outChars.clear();
                            var res = decoder.decode(carry, outChars, false);
                            outChars.flip();
                            chunkText.append(outChars);
                            if (res.isUnderflow()) break;
                        }
                        carry.compact();

                        if (chunkText.length() > 0 && !stream.cancelled.get() && !stream.finished.get()) {
                            JSObject chunkEvent = new JSObject();
                            chunkEvent.put("streamId", streamId);
                            chunkEvent.put("chunk", chunkText.toString());
                            notifyListeners("streamChunk", chunkEvent);
                        }
                    }

                    if (!stream.cancelled.get() && !stream.finished.get()) {
                        carry.flip();
                        outChars.clear();
                        decoder.decode(carry, outChars, true);
                        decoder.flush(outChars);
                        outChars.flip();
                        if (outChars.hasRemaining()) {
                            JSObject tailEvent = new JSObject();
                            tailEvent.put("streamId", streamId);
                            tailEvent.put("chunk", outChars.toString());
                            notifyListeners("streamChunk", tailEvent);
                        }
                    }
                }
            }

            emitDoneOnce(streamId, stream);
        } catch (Exception ex) {
            if (stream.cancelled.get()) {
                emitDoneOnce(streamId, stream);
            } else {
                android.util.Log.w("UnboundBridge", "Stream failed: " + ex.getClass().getSimpleName() + ": " + String.valueOf(ex.getMessage()));
                emitErrorOnce(streamId, stream, "Transport error: " + ex.getClass().getSimpleName());
            }
        } finally {
            activeStreams.remove(streamId, stream);
            if (response != null) {
                try {
                    response.close();
                } catch (Exception ignored) {
                }
            }
        }
    }

    private SecretKey getOrCreateMasterKey() throws Exception {
        KeyStore keyStore = KeyStore.getInstance(KEYSTORE_PROVIDER);
        keyStore.load(null);
        KeyStore.Entry existing = keyStore.getEntry(KEY_ALIAS, null);
        if (existing instanceof KeyStore.SecretKeyEntry) {
            return ((KeyStore.SecretKeyEntry) existing).getSecretKey();
        }
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE_PROVIDER);
        KeyGenParameterSpec spec = new KeyGenParameterSpec.Builder(
            KEY_ALIAS,
            KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT
        )
            .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
            .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
            .setKeySize(256)
            .build();
        generator.init(spec);
        return generator.generateKey();
    }

    @SuppressWarnings("deprecation")
    private boolean isMasterKeyHardwareBacked() {
        try {
            SecretKey masterKey = getOrCreateMasterKey();
            SecretKeyFactory factory = SecretKeyFactory.getInstance(masterKey.getAlgorithm(), KEYSTORE_PROVIDER);
            KeyInfo keyInfo = (KeyInfo) factory.getKeySpec(masterKey, KeyInfo.class);
            return keyInfo != null && keyInfo.isInsideSecureHardware();
        } catch (Exception ignored) {
            return false;
        }
    }

    private SharedPreferences getVaultPrefs() {
        return getContext().getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
    }

    @PluginMethod
    public void vaultInfo(PluginCall call) {
        JSObject info = new JSObject();
        info.put("backend", "android-keystore");
        info.put("hardwareBacked", isMasterKeyHardwareBacked());
        call.resolve(info);
    }

    private void encryptAndStoreSecret(String key, String rawJson) throws Exception {
        SecretKey masterKey = getOrCreateMasterKey();
        Cipher cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION);
        cipher.init(Cipher.ENCRYPT_MODE, masterKey);
        byte[] iv = cipher.getIV();
        byte[] ciphertext = cipher.doFinal(rawJson.getBytes(StandardCharsets.UTF_8));
        byte[] combined = new byte[iv.length + ciphertext.length];
        System.arraycopy(iv, 0, combined, 0, iv.length);
        System.arraycopy(ciphertext, 0, combined, iv.length, ciphertext.length);
        String encoded = Base64.encodeToString(combined, Base64.NO_WRAP);
        boolean committed = getVaultPrefs().edit().putString(key, encoded).commit();
        if (!committed) {
            throw new java.io.IOException("AndroidKeyStore persist failed");
        }
    }

    private String decryptRawSecret(String key) throws Exception {
        String encoded = getVaultPrefs().getString(key, null);
        if (encoded == null) {
            return null;
        }
        byte[] combined = Base64.decode(encoded, Base64.NO_WRAP);
        if (combined.length <= GCM_IV_LENGTH) {
            throw new java.io.IOException("Corrupted secret entry");
        }
        byte[] iv = new byte[GCM_IV_LENGTH];
        byte[] ciphertext = new byte[combined.length - GCM_IV_LENGTH];
        System.arraycopy(combined, 0, iv, 0, GCM_IV_LENGTH);
        System.arraycopy(combined, GCM_IV_LENGTH, ciphertext, 0, ciphertext.length);

        SecretKey masterKey = getOrCreateMasterKey();
        Cipher cipher = Cipher.getInstance(AES_GCM_TRANSFORMATION);
        cipher.init(Cipher.DECRYPT_MODE, masterKey, new GCMParameterSpec(GCM_TAG_BITS, iv));
        byte[] plain = cipher.doFinal(ciphertext);
        return new String(plain, StandardCharsets.UTF_8);
    }

    @PluginMethod
    public void vaultSet(PluginCall call) {
        String key = call.getString("key");
        String value = call.getString("value");
        String allowedOrigin = call.getString("allowedOrigin");
        if (key == null || key.isEmpty() || value == null) {
            call.reject("Missing key or value");
            return;
        }
        try {
            encryptAndStoreSecret(key, encodeVaultRecord(value, allowedOrigin));
            call.resolve();
        } catch (Exception ex) {
            call.reject("AndroidKeyStore encrypt failed: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void vaultCopy(PluginCall call) {
        String fromKey = call.getString("fromKey");
        String toKey = call.getString("toKey");
        String allowedOrigin = call.getString("allowedOrigin");
        if (fromKey == null || fromKey.isEmpty() || toKey == null || toKey.isEmpty()) {
            call.reject("Missing fromKey or toKey");
            return;
        }
        try {
            String raw = decryptRawSecret(fromKey);
            JSObject result = new JSObject();
            if (raw == null) {
                result.put("copied", false);
                call.resolve(result);
                return;
            }
            DecodedVaultRecord record = decodeVaultRecord(raw);
            String reqOrigin = normalizeOrigin(allowedOrigin);
            String effectiveOrigin;
            if (record.allowedOrigin != null && !record.allowedOrigin.isEmpty()) {
                if (reqOrigin != null && !reqOrigin.equals(record.allowedOrigin)) {
                    call.reject("Blocked: cannot rebind credential origin");
                    return;
                }
                effectiveOrigin = record.allowedOrigin;
            } else {
                effectiveOrigin = reqOrigin;
            }
            encryptAndStoreSecret(toKey, encodeVaultRecord(record.value, effectiveOrigin));
            result.put("copied", true);
            call.resolve(result);
        } catch (Exception ex) {
            call.reject("AndroidKeyStore copy failed: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void vaultGet(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("Missing key");
            return;
        }
        try {
            // Verify entry exists and decrypts cleanly; NEVER return plaintext to JS!
            String raw = decryptRawSecret(key);
            JSObject result = new JSObject();
            if (raw == null) {
                result.put("value", JSObject.NULL);
            } else {
                result.put("value", VAULT_REF_PREFIX + key + VAULT_REF_SUFFIX);
            }
            call.resolve(result);
        } catch (Exception ex) {
            call.reject("AndroidKeyStore decrypt failed: " + ex.getMessage());
        }
    }

    @PluginMethod
    public void vaultDelete(PluginCall call) {
        String key = call.getString("key");
        if (key == null || key.isEmpty()) {
            call.reject("Missing key");
            return;
        }
        boolean committed = getVaultPrefs().edit().remove(key).commit();
        if (!committed) {
            call.reject("AndroidKeyStore delete failed");
            return;
        }
        call.resolve();
    }

    @PluginMethod
    public void vaultListKeys(PluginCall call) {
        Map<String, ?> all = getVaultPrefs().getAll();
        List<String> keys = new ArrayList<>(all.keySet());
        Collections.sort(keys);
        JSObject result = new JSObject();
        result.put("keys", new JSArray(keys));
        call.resolve(result);
    }
}
