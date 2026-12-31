package com.liraconverter.app;

import android.content.pm.PackageInfo;
import android.content.pm.Signature;
import org.junit.Test;
import org.junit.runner.RunWith;
import org.robolectric.RobolectricTestRunner;
import org.robolectric.annotation.Config;
import static org.junit.Assert.*;

@RunWith(RobolectricTestRunner.class)
@Config(sdk = 34)
public class ApkUpdateTest {
    @Test public void onlyOfficialVersionedReleaseFiles() {
        String url = "https://github.com/abdulsalamtalaj-web/sarraf/releases/download/v3.3.14/sarraf.apk";
        assertTrue(SarrafNativePlugin.allowedRelease(url));
        assertTrue(SarrafNativePlugin.allowedRelease(url.replace("v3.3.14","v4.4.0")));
        assertFalse(SarrafNativePlugin.allowedRelease(url.replace("v3.3.14","v4.4")));
        assertFalse(SarrafNativePlugin.allowedRelease(url.replace("https:", "http:")));
        assertFalse(SarrafNativePlugin.allowedRelease(url.replace("sarraf/releases", "another/releases")));
        assertFalse(SarrafNativePlugin.allowedRelease(url.replace("github.com", "github.com.example.org")));
        assertFalse(SarrafNativePlugin.allowedRelease(url + "?next=other"));
    }

    @Test public void rejectsMissingOrDifferentSigningCertificates() {
        PackageInfo current = new PackageInfo(), incoming = new PackageInfo();
        current.signatures = new Signature[]{ new Signature("abcd") };
        assertFalse(SarrafNativePlugin.sameSigner(current, incoming));
        incoming.signatures = new Signature[]{ new Signature("0001") };
        assertFalse(SarrafNativePlugin.sameSigner(current, incoming));
        incoming.signatures = new Signature[]{ new Signature("abcd") };
        assertTrue(SarrafNativePlugin.sameSigner(current, incoming));
        incoming.signatures = new Signature[]{ new Signature("abcd"), new Signature("0001") };
        assertFalse(SarrafNativePlugin.sameSigner(current, incoming));
    }
}
