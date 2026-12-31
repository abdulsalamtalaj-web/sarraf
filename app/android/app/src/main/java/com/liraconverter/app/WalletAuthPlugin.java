package com.liraconverter.app;

import android.hardware.biometrics.BiometricPrompt;
import android.os.Build;
import android.os.CancellationSignal;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.security.KeyStore;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

/** The device key can only wrap or unwrap a wallet key with a biometric prompt. */
@CapacitorPlugin(name="WalletAuth")
public class WalletAuthPlugin extends Plugin {
    private final AtomicBoolean busy=new AtomicBoolean();
    private static final String ALIAS="sarraf.wallet.42";
    @PluginMethod public void key(PluginCall call){
        if(Build.VERSION.SDK_INT<28){call.reject("unavailable");return;}
        if(!busy.compareAndSet(false,true)){call.reject("busy");return;}
        getActivity().runOnUiThread(()->authenticate(call));
    }
    private void fail(PluginCall call){busy.set(false);call.reject("biometric_unavailable");}
    @androidx.annotation.RequiresApi(28)
    private void authenticate(PluginCall call){
        try{
            boolean enroll=call.getString("key")!=null;
            KeyStore ks=KeyStore.getInstance("AndroidKeyStore");ks.load(null);
            if(!ks.containsAlias(ALIAS)){
                if(!enroll){fail(call);return;}
                KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
                KeyGenParameterSpec.Builder spec=new KeyGenParameterSpec.Builder(ALIAS,
                    KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
                    .setBlockModes(KeyProperties.BLOCK_MODE_GCM).setKeySize(256)
                    .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                    .setUserAuthenticationRequired(true).setInvalidatedByBiometricEnrollment(true);
                if(Build.VERSION.SDK_INT>=30)spec.setUserAuthenticationParameters(0,KeyProperties.AUTH_BIOMETRIC_STRONG);
                generator.init(spec.build());generator.generateKey();
            }
            SecretKey key=(SecretKey)ks.getKey(ALIAS,null);
            Cipher cipher=Cipher.getInstance("AES/GCM/NoPadding");
            String[] fields=enroll?new String[]{call.getString("key")}:call.getString("wrapped","").split("[.]");
            byte[] input=Base64.decode(fields[0],Base64.NO_WRAP);
            if(enroll&&input.length==32)cipher.init(Cipher.ENCRYPT_MODE,key);
            else if(!enroll&&input.length==48&&fields.length==2)
                cipher.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,Base64.decode(fields[1],Base64.NO_WRAP)));
            else{fail(call);return;}
            BiometricPrompt.Builder prompt=new BiometricPrompt.Builder(getActivity()).setTitle("محفظة صرّاف")
                .setSubtitle(enroll?"تفعيل القفل على هذا الجهاز":"فتح المحفظة")
                .setNegativeButton("إلغاء",getActivity().getMainExecutor(),(dialog,i)->fail(call));
            if(Build.VERSION.SDK_INT>=30)prompt.setAllowedAuthenticators(android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG);
            prompt.build().authenticate(new BiometricPrompt.CryptoObject(cipher),new CancellationSignal(),
                getActivity().getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
                  @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                    try{
                        Cipher c=result.getCryptoObject().getCipher();
                        String value=Base64.encodeToString(c.doFinal(input),Base64.NO_WRAP);
                        JSObject reply=new JSObject();
                        if(enroll)reply.put("wrapped",value+"."+Base64.encodeToString(c.getIV(),Base64.NO_WRAP));
                        else reply.put("key",value);
                        busy.set(false);call.resolve(reply);
                    }catch(Exception e){fail(call);}
                  }
                  @Override public void onAuthenticationError(int code,CharSequence text){fail(call);}
                });
        }catch(Exception e){fail(call);}
    }
}
