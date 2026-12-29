package software.lull.sail;

import android.os.Build;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.IOException;
import java.security.GeneralSecurityException;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The connection to the PC, for the web view: lines of JSON in and out. The phone's key stays on
 * this side, also while it pairs.
 */
@CapacitorPlugin(name = "SailLink")
public class LinkPlugin extends Plugin {

    private static final int ANSWER_MS = 8000;

    /** Opening, writing and closing, one after another. */
    private final ExecutorService work = Executors.newSingleThreadExecutor();
    private KeyVault vault;
    private volatile PcSocket pc;

    private static final class Refused extends Exception {

        final String code;

        Refused(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    @Override
    public void load() {
        vault = new KeyVault(getContext());
    }

    /** Which PC this phone is paired with, without the key. */
    @PluginMethod
    public void saved(PluginCall call) {
        work.execute(() -> {
            JSObject out = new JSObject();
            JSONObject paired = readPaired();
            if (paired != null) out.put("pc", paired.optString("pc"));
            call.resolve(out);
        });
    }

    @PluginMethod
    public void pair(PluginCall call) {
        work.execute(() ->
            answer(call, () -> {
                JSONObject params = new JSONObject()
                    .put("code", call.getString("secret"))
                    .put("name", Build.MODEL);
                List<String> hosts = strings(call.getArray("hosts"));
                return open(hosts, call.getInt("port", 0), call.getString("pin", ""), "pair", params, null);
            })
        );
    }

    @PluginMethod
    public void connect(PluginCall call) {
        work.execute(() ->
            answer(call, () -> {
                JSONObject paired = readPaired();
                if (paired == null) throw new Refused("not_paired", "This phone is not paired.");
                String key = paired.getString("key");
                JSONObject params = new JSONObject().put("key", key);
                List<String> hosts = strings(paired.getJSONArray("hosts"));
                return open(hosts, paired.getInt("port"), paired.getString("pin"), "hello", params, key);
            })
        );
    }

    @PluginMethod
    public void send(PluginCall call) {
        String line = call.getString("line", "");
        work.execute(() -> {
            PcSocket to = pc;
            try {
                if (to == null) throw new IOException("Not connected.");
                to.write(line);
                call.resolve();
            } catch (IOException e) {
                if (to != null) to.close();
                call.reject("The PC is not reachable.", "unreachable");
            }
        });
    }

    @PluginMethod
    public void close(PluginCall call) {
        hangUp();
        call.resolve();
    }

    /** Forgets the PC and the key. */
    @PluginMethod
    public void forget(PluginCall call) {
        hangUp();
        work.execute(() -> {
            hangUp();
            vault.forget();
            call.resolve();
        });
    }

    @Override
    protected void handleOnDestroy() {
        hangUp();
        work.shutdown();
    }

    private void hangUp() {
        PcSocket was = pc;
        pc = null;
        if (was != null) was.close();
    }

    private JSObject open(List<String> hosts, int port, String pin, String method, JSONObject params, String key)
        throws IOException, JSONException, GeneralSecurityException, Refused {
        hangUp();
        PcSocket to = PcSocket.open(hosts, port, pin);
        try {
            to.waitAtMost(ANSWER_MS);
            to.write(new JSONObject().put("id", 0).put("method", method).put("params", params).toString());
            String line = to.readLine();
            if (line == null) throw new IOException("The PC hung up.");
            JSONObject said = new JSONObject(line);
            JSONObject error = said.optJSONObject("error");
            if (error != null) throw new Refused(error.optString("code"), error.optString("message"));
            JSONObject result = said.getJSONObject("result");
            save(result, to, key != null ? key : result.getString("key"));
            to.waitAtMost(0);
            pc = to;
            new Thread(() -> read(to), "sail-link").start();
            return new JSObject().put("pc", result.getString("pc"));
        } catch (IOException | JSONException | GeneralSecurityException | Refused | RuntimeException e) {
            to.close();
            throw e;
        }
    }

    /** The PC tells where it is now. The address that worked stays, for one the PC does not know. */
    private void save(JSONObject hello, PcSocket to, String key) throws JSONException, GeneralSecurityException {
        Set<String> hosts = new LinkedHashSet<>();
        hosts.add(to.host);
        hosts.addAll(strings(hello.getJSONArray("hosts")));
        String next = new JSONObject()
            .put("pc", hello.getString("pc"))
            .put("port", hello.getInt("port"))
            .put("hosts", new JSONArray(hosts))
            .put("pin", to.fingerprint)
            .put("key", key)
            .toString();
        if (!next.equals(vault.read())) vault.save(next);
    }

    private void read(PcSocket from) {
        try {
            for (String line; (line = from.readLine()) != null;) {
                if (pc != from) break;
                notifyListeners("line", new JSObject().put("line", line));
            }
        } catch (IOException ignored) {}
        from.close();
        if (pc != from) return;
        pc = null;
        notifyListeners("closed", new JSObject());
    }

    private interface Work {
        JSObject run() throws IOException, JSONException, GeneralSecurityException, Refused;
    }

    private void answer(PluginCall call, Work job) {
        try {
            call.resolve(job.run());
        } catch (Refused e) {
            call.reject(e.getMessage(), e.code);
        } catch (IOException e) {
            if (PcSocket.isWrongPc(e)) call.reject("Another computer answered.", "wrong_pc");
            else call.reject("The PC is not reachable.", "unreachable");
        } catch (JSONException | GeneralSecurityException | RuntimeException e) {
            call.reject("Something went wrong: " + e.getClass().getSimpleName(), "failed");
        }
    }

    private JSONObject readPaired() {
        String text = vault.read();
        try {
            return text == null ? null : new JSONObject(text);
        } catch (JSONException e) {
            return null;
        }
    }

    private static List<String> strings(JSONArray list) throws JSONException {
        List<String> out = new ArrayList<>();
        for (int i = 0; list != null && i < list.length(); i++) out.add(list.getString(i));
        return out;
    }
}
