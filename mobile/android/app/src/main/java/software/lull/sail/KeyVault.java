package software.lull.sail;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/**
 * Keeps one text, encrypted with a key that lives in the Android Keystore and never leaves it. A
 * copy of the app's files is of no use on another phone.
 */
final class KeyVault {

    private static final String KEYSTORE = "AndroidKeyStore";
    private static final String ALIAS = "sail-pc";
    private static final String CIPHER = "AES/GCM/NoPadding";
    private static final int IV_BYTES = 12;

    private final SharedPreferences store;

    KeyVault(Context context) {
        store = context.getSharedPreferences("vault", Context.MODE_PRIVATE);
    }

    void save(String text) throws GeneralSecurityException {
        KeyGenerator generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, KEYSTORE);
        generator.init(
            new KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build()
        );
        Cipher cipher = Cipher.getInstance(CIPHER);
        cipher.init(Cipher.ENCRYPT_MODE, generator.generateKey());
        byte[] sealed = cipher.doFinal(text.getBytes(StandardCharsets.UTF_8));
        byte[] all = new byte[IV_BYTES + sealed.length];
        System.arraycopy(cipher.getIV(), 0, all, 0, IV_BYTES);
        System.arraycopy(sealed, 0, all, IV_BYTES, sealed.length);
        store.edit().putString("pc", Base64.encodeToString(all, Base64.NO_WRAP)).commit();
    }

    /** Null when nothing is saved, or when the key that opens it is gone. */
    String read() {
        String saved = store.getString("pc", null);
        if (saved == null) return null;
        try {
            KeyStore keys = KeyStore.getInstance(KEYSTORE);
            keys.load(null);
            SecretKey key = (SecretKey) keys.getKey(ALIAS, null);
            if (key == null) return null;
            byte[] all = Base64.decode(saved, Base64.NO_WRAP);
            Cipher cipher = Cipher.getInstance(CIPHER);
            cipher.init(Cipher.DECRYPT_MODE, key, new GCMParameterSpec(128, all, 0, IV_BYTES));
            return new String(cipher.doFinal(all, IV_BYTES, all.length - IV_BYTES), StandardCharsets.UTF_8);
        } catch (GeneralSecurityException | java.io.IOException | IllegalArgumentException e) {
            return null;
        }
    }

    void forget() {
        store.edit().clear().commit();
        try {
            KeyStore keys = KeyStore.getInstance(KEYSTORE);
            keys.load(null);
            keys.deleteEntry(ALIAS);
        } catch (GeneralSecurityException | java.io.IOException ignored) {}
    }
}
