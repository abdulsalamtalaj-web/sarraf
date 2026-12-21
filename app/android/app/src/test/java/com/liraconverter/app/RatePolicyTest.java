package com.liraconverter.app;

import org.junit.Test;
import static org.junit.Assert.*;

public class RatePolicyTest {
    @Test public void scalesThreeDigitsAndOldPoundsTogether() {
        double[] usd = {146500, 147000};
        assertTrue(RatePolicy.normalize(usd, 50, 2000));
        assertArrayEquals(new double[]{146.5, 147}, usd, .0001);
        double[] old = {14650, 14700};
        assertTrue(RatePolicy.normalize(old, 50, 2000));
        assertArrayEquals(usd, old, .0001);
        double[] eur = {161500, 163900};
        assertTrue(RatePolicy.normalize(eur, 50, 2500));
        assertArrayEquals(new double[]{161.5, 163.9}, eur, .0001);
        assertFalse(RatePolicy.normalize(new double[]{140, 14500}, 50, 2000));
        assertFalse(RatePolicy.normalize(new double[]{155, 145}, 50, 2000));
    }

    @Test public void recentCacheDoesNotBlockManualRefreshOrFirstLoad() {
        long now = 10000000L;
        assertFalse(RatePolicy.needsFetch(now, now - 1, false));
        assertTrue(RatePolicy.needsFetch(now, now, true));
        assertTrue(RatePolicy.needsFetch(now, now - 600000, false));
        assertTrue(RatePolicy.needsFetch(now, 0, false));
    }

    @Test public void datedQuotesCannotRegress() {
        assertFalse(RatePolicy.acceptPost(500, 0, 600));
        assertFalse(RatePolicy.acceptPost(500, 499, 600));
        assertFalse(RatePolicy.acceptPost(500, 600000, 600));
        assertTrue(RatePolicy.acceptPost(500, 500, 600));
        assertTrue(RatePolicy.acceptPost(500, 555, 600));
    }
}
