package kr.ac.kdu.focurve;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import static kr.ac.kdu.focurve.MemberAuth.*;

/** Encoding used by extension/member-a1/contract.mjs for APPLY_POLICY's JSON domain. */
final class BrowserFocusCanonical {
    private BrowserFocusCanonical() {}
    static String digest(JsonNode node) { return hash(encode(node)); }

    static String encode(JsonNode node) {
        if(node.isObject()){
            var keys=new ArrayList<String>();node.fieldNames().forEachRemaining(keys::add);
            // JSON.stringify enumerates ECMAScript array-index properties first, even after Object.keys.sort().
            keys.sort(Comparator.comparingLong(BrowserFocusCanonical::arrayIndex).thenComparing(Comparator.naturalOrder()));
            var parts=new StringJoiner(",","{","}");
            for(String key:keys)parts.add(string(key)+":"+encode(node.get(key)));
            return parts.toString();
        }
        if(node.isArray()) {
            var items=new StringJoiner(",","[","]");
            for(JsonNode item:node)items.add(encode(item));
            return items.toString();
        }
        if(node.isTextual())return string(node.asText());
        if(node.isBoolean() || node.isNull())return AdditionalConfigContract.canonical(node);
        // Session command fields use safe integers only. Unknown number representations require extension-contract review.
        check(node.isIntegralNumber() && node.canConvertToLong() && node.asLong()>=-9007199254740991L && node.asLong()<=9007199254740991L,409,"UNSUPPORTED_FOCUS_CANONICAL_VALUE");
        return AdditionalConfigContract.canonical(node);
    }

    private static long arrayIndex(String key) {
        if(!key.matches("0|[1-9][0-9]{0,9}"))return Long.MAX_VALUE;
        long value=Long.parseLong(key);
        return value<4294967295L?value:Long.MAX_VALUE;
    }
    private static String string(String text) {
        var out=new StringBuilder().append('"');
        for(int i=0;i<text.length();i++) {
            char ch=text.charAt(i);
            switch(ch) {
                case '"' -> out.append("\\\"");
                case '\\' -> out.append("\\\\");
                case '\b' -> out.append("\\b");
                case '\t' -> out.append("\\t");
                case '\n' -> out.append("\\n");
                case '\f' -> out.append("\\f");
                case '\r' -> out.append("\\r");
                default -> {
                    if(Character.isHighSurrogate(ch) && i+1<text.length() && Character.isLowSurrogate(text.charAt(i+1))) {
                        out.append(ch).append(text.charAt(++i));
                    } else if(ch<32 || Character.isSurrogate(ch)) {
                        out.append("\\u").append(java.util.HexFormat.of().toHexDigits(ch));
                    } else out.append(ch);
                }
            }
        }
        return out.append('"').toString();
    }
}
