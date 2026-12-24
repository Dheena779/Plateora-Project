package com.plateora.mobile;

import java.net.URI;
import java.util.Locale;

/** Restricts connections to an HTTPS origin or an explicitly enabled private-network pilot origin. */
public final class WorkspacePolicy {
    private WorkspacePolicy() {}
    public static String normalize(String value, boolean allowLanHttp) {
        try {
            URI uri = new URI(value.trim());
            String host = uri.getHost(), scheme = uri.getScheme();
            if (host == null || scheme == null || uri.getRawUserInfo() != null || uri.getRawQuery() != null || uri.getRawFragment() != null || !uri.getRawPath().isEmpty() && !uri.getRawPath().equals("/") || uri.getPort() == 0 || uri.getPort() > 65535) throw new IllegalArgumentException();
            host = host.toLowerCase(Locale.ROOT); scheme = scheme.toLowerCase(Locale.ROOT);
            if (!scheme.equals("https") && !(allowLanHttp && scheme.equals("http") && privateIpv4(host))) throw new IllegalArgumentException();
            if (host.equals("0.0.0.0") || host.equals("[::]") || host.equals("169.254.169.254")) throw new IllegalArgumentException();
            int port = uri.getPort();
            if (port == 443 && scheme.equals("https") || port == 80 && scheme.equals("http")) port = -1;
            return scheme + "://" + host + (port < 0 ? "" : ":" + port);
        } catch (Exception error) { throw new IllegalArgumentException("Use the HTTPS workspace address supplied by your administrator. Private IPv4 HTTP addresses are accepted only in the pilot build."); }
    }
    private static boolean privateIpv4(String host) {
        String[] parts=host.split("\\."); if(parts.length!=4)return false;
        int[] n=new int[4];
        try{for(int i=0;i<4;i++){if(!parts[i].matches("[0-9]{1,3}"))return false;n[i]=Integer.parseInt(parts[i]);if(n[i]>255)return false;}}catch(Exception ignored){return false;}
        return n[0]==10 || n[0]==127 || n[0]==192&&n[1]==168 || n[0]==172&&n[1]>=16&&n[1]<=31;
    }
    public static boolean sameOrigin(String url,String origin) {
        try { URI u=URI.create(url);return normalize(u.getScheme()+"://"+u.getRawAuthority(),true).equals(origin); }catch(Exception error){return false;}
    }
}
