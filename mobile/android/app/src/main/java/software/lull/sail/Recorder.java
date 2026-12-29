package software.lull.sail;

import android.annotation.SuppressLint;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import java.io.ByteArrayOutputStream;

/** The microphone while the button is held: 16 kHz mono 16-bit, in memory only. */
final class Recorder {

    private static final int RATE = 16_000;
    private static final int MAX_BYTES = 60 * RATE * 2;

    private final ByteArrayOutputStream sound = new ByteArrayOutputStream();
    private final AudioRecord mic;
    private final Thread thread;
    private volatile boolean held = true;

    @SuppressLint("MissingPermission")
    Recorder() {
        int buffer = Math.max(
            AudioRecord.getMinBufferSize(RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT),
            RATE / 2
        );
        mic = new AudioRecord(
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            RATE,
            AudioFormat.CHANNEL_IN_MONO,
            AudioFormat.ENCODING_PCM_16BIT,
            buffer
        );
        if (mic.getState() != AudioRecord.STATE_INITIALIZED) {
            mic.release();
            throw new IllegalStateException("The microphone is in use.");
        }
        mic.startRecording();
        thread = new Thread(this::read, "sail-mic");
        thread.start();
    }

    private void read() {
        byte[] part = new byte[RATE / 10 * 2];
        while (held && sound.size() < MAX_BYTES) {
            int n = mic.read(part, 0, part.length);
            if (n < 0) break;
            sound.write(part, 0, Math.min(n, MAX_BYTES - sound.size()));
        }
        mic.stop();
        mic.release();
    }

    byte[] stop() {
        held = false;
        try {
            thread.join(2000);
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
        }
        return sound.toByteArray();
    }
}
