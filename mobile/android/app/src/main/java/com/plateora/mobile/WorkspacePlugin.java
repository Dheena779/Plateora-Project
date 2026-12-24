package com.plateora.mobile;

import android.content.Intent;
import android.content.Context;
import android.webkit.CookieManager;
import android.webkit.WebStorage;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import org.json.JSONObject;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name="Workspace")
public class WorkspacePlugin extends Plugin {
    static JSONObject config(Context context) throws Exception {
        try(java.io.InputStream stream=context.getAssets().open("public/mobile-config.json")) { return new JSONObject(new String(read(stream),StandardCharsets.UTF_8)); }
    }
    private static byte[] read(java.io.InputStream stream) throws java.io.IOException {java.io.ByteArrayOutputStream bytes=new java.io.ByteArrayOutputStream();byte[] buffer=new byte[1024];int n;while((n=stream.read(buffer))!=-1)bytes.write(buffer,0,n);return bytes.toByteArray();}
    @PluginMethod public void connection(PluginCall call) {
        JSObject result=new JSObject();result.put("url",getContext().getSharedPreferences("malar_connection",Context.MODE_PRIVATE).getString("url",""));call.resolve(result);
    }
    @PluginMethod public void open(PluginCall call) {
        try {
            JSONObject configuration=config(getContext());
            String url=WorkspacePolicy.normalize(call.getString("url",""),configuration.optBoolean("allowLanHttp",false));
            String fixed=configuration.optString("workspaceUrl","");
            if(!fixed.isEmpty()&&!url.equals(WorkspacePolicy.normalize(fixed,configuration.optBoolean("allowLanHttp",false)))) {call.reject("This build is configured for another workspace.");return;}
            getContext().getSharedPreferences("malar_connection",Context.MODE_PRIVATE).edit().putString("url",url).apply();
            getActivity().runOnUiThread(()->{Intent intent=new Intent(getActivity(),WorkspaceActivity.class);intent.putExtra("url",url);getActivity().startActivity(intent);call.resolve();});
        } catch(Exception error){call.reject(error.getMessage());}
    }
    @PluginMethod public void forget(PluginCall call) {
        getActivity().runOnUiThread(()->{CookieManager.getInstance().removeAllCookies(done->{CookieManager.getInstance().flush();WebStorage.getInstance().deleteAllData();getContext().getSharedPreferences("malar_connection",Context.MODE_PRIVATE).edit().clear().apply();call.resolve();});});
    }
}
