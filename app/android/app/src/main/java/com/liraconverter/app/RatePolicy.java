package com.liraconverter.app;

/** Same unit rules as parser.js fixUnits. Scale a pair together, never one side alone. */
final class RatePolicy {
    private RatePolicy() {}

    static boolean normalize(double[] pair, double min, double max) {
        double buy = pair[0], sell = pair[1];
        if (!(buy > 0 && buy <= sell)) return false;
        double scale = 1;
        if (buy > 50000 && (max == 2000 || max == 2500)
                && sell / 1000 <= (max == 2000 ? 500 : 600)) {
            scale = 1000;
        } else if (buy > max) {
            scale = 100;
        }
        if (buy / scale < min || sell / scale > max) return false;
        pair[0] = buy / scale;
        pair[1] = sell / scale;
        return true;
    }

    static boolean needsFetch(long now, long fetched, boolean manual) {
        return manual || fetched <= 0 || fetched > now || now - fetched >= 10 * 60000L;
    }

    static boolean acceptPost(long previous, long incoming, long now) {
        return incoming >= previous && incoming <= now + 5 * 60000L;
    }
}
