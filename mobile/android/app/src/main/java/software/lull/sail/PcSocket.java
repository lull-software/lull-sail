package software.lull.sail;

import java.io.ByteArrayOutputStream;
import java.io.Closeable;
import java.io.IOException;
import java.io.InputStream;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.cert.CertificateException;
import java.security.cert.X509Certificate;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletionService;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.ExecutorCompletionService;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import javax.net.ssl.SSLContext;
import javax.net.ssl.SSLSocket;
import javax.net.ssl.TrustManager;
import javax.net.ssl.X509TrustManager;

/**
 * A TLS 1.3 connection to the PC, which must show the key the pairing code named. Its certificate
 * is self-signed, so that key is all there is to check, and nothing is sent before it was.
 */
final class PcSocket implements Closeable {

    static final class WrongPc extends CertificateException {}

    private static final int CONNECT_MS = 4000;
    private static final int HANDSHAKE_MS = 5000;
    private static final int MAX_LINE = 8 * 1024 * 1024;

    final String host;
    /** The SHA-256 of the PC's key, in hex. */
    final String fingerprint;
    private final SSLSocket socket;
    private final InputStream in;

    private PcSocket(String host, SSLSocket socket, String fingerprint) throws IOException {
        this.host = host;
        this.socket = socket;
        this.fingerprint = fingerprint;
        this.in = new java.io.BufferedInputStream(socket.getInputStream(), 16 * 1024);
    }

    /** Tries every address at once and keeps the first that is the PC. */
    static PcSocket open(List<String> hosts, int port, String pin) throws IOException {
        ExecutorService pool = Executors.newCachedThreadPool();
        CompletionService<PcSocket> tries = new ExecutorCompletionService<>(pool);
        List<Future<PcSocket>> all = new ArrayList<>();
        for (String host : hosts) all.add(tries.submit(() -> dial(host, port, pin)));
        IOException why = new IOException("No address of the PC answers.");
        PcSocket found = null;
        try {
            for (int i = 0; i < all.size() && found == null; i++) {
                try {
                    found = tries.take().get();
                } catch (ExecutionException e) {
                    if (isWrongPc(e)) why = new IOException(new WrongPc());
                }
            }
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        PcSocket kept = found;
        for (Future<PcSocket> other : all) {
            pool.execute(() -> {
                try {
                    PcSocket late = other.get();
                    if (late != kept) late.close();
                } catch (InterruptedException | ExecutionException ignored) {}
            });
        }
        pool.shutdown();
        if (found == null) throw why;
        return found;
    }

    static boolean isWrongPc(Throwable e) {
        for (Throwable t = e; t != null; t = t.getCause()) if (t instanceof WrongPc) return true;
        return false;
    }

    private static PcSocket dial(String host, int port, String pin) throws IOException, GeneralSecurityException {
        Socket plain = new Socket();
        try {
            plain.setTcpNoDelay(true);
            plain.setKeepAlive(true);
            plain.connect(new InetSocketAddress(host, port), CONNECT_MS);
            plain.setSoTimeout(HANDSHAKE_MS);
            Pinned pinned = new Pinned(pin);
            SSLContext tls = SSLContext.getInstance("TLSv1.3");
            tls.init(null, new TrustManager[] { pinned }, null);
            SSLSocket socket = (SSLSocket) tls.getSocketFactory().createSocket(plain, host, port, true);
            socket.setEnabledProtocols(new String[] { "TLSv1.3" });
            socket.startHandshake();
            if (pinned.seen == null) throw new WrongPc();
            return new PcSocket(host, socket, pinned.seen);
        } catch (IOException | GeneralSecurityException | RuntimeException e) {
            plain.close();
            throw e;
        }
    }

    private static final class Pinned implements X509TrustManager {

        private final String pin;
        private volatile String seen;

        Pinned(String pin) {
            this.pin = pin;
        }

        @Override
        public void checkServerTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            String found;
            try {
                byte[] hash = MessageDigest.getInstance("SHA-256").digest(chain[0].getPublicKey().getEncoded());
                StringBuilder hex = new StringBuilder();
                for (byte b : hash) hex.append(String.format("%02x", b));
                found = hex.toString();
            } catch (GeneralSecurityException e) {
                throw new CertificateException(e);
            }
            // 25 digits are the 100 bits of a pairing code.
            if (pin.length() < 25 || !found.startsWith(pin)) throw new WrongPc();
            seen = found;
        }

        @Override
        public void checkClientTrusted(X509Certificate[] chain, String authType) throws CertificateException {
            throw new CertificateException();
        }

        @Override
        public X509Certificate[] getAcceptedIssuers() {
            return new X509Certificate[0];
        }
    }

    /** 0 waits for as long as it takes. */
    void waitAtMost(int ms) throws IOException {
        socket.setSoTimeout(ms);
    }

    synchronized void write(String line) throws IOException {
        socket.getOutputStream().write((line + "\n").getBytes(StandardCharsets.UTF_8));
        socket.getOutputStream().flush();
    }

    /** Null at the end. */
    String readLine() throws IOException {
        ByteArrayOutputStream line = new ByteArrayOutputStream();
        for (int b; (b = in.read()) != -1;) {
            if (b == '\n') return line.toString("UTF-8");
            if (line.size() >= MAX_LINE) throw new IOException("Line too long.");
            line.write(b);
        }
        return null;
    }

    @Override
    public void close() {
        try {
            socket.close();
        } catch (IOException ignored) {}
    }
}
