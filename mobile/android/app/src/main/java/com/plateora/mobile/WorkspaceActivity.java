package com.plateora.mobile;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.pm.PackageManager;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Bundle;
import android.print.PrintManager;
import android.view.View;
import android.webkit.CookieManager;
import android.webkit.GeolocationPermissions;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.WebSettings;
import android.widget.Toast;
import androidx.activity.OnBackPressedCallback;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.appcompat.app.AlertDialog;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.content.FileProvider;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewFeature;
import com.plateora.mobile.databinding.ActivityWorkspaceBinding;
import org.json.JSONObject;
import java.io.File;
import java.io.FileOutputStream;
import java.util.Collections;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** A separate WebView keeps remote restaurant content away from the Capacitor plugin bridge. */
public class WorkspaceActivity extends AppCompatActivity {
    private ActivityWorkspaceBinding ui;
    private String origin;
    private ValueCallback<Uri[]> filePicker;
    private GeolocationPermissions.Callback locationCallback;
    private String locationOrigin;
    private AlertDialog locationPrompt;
    private boolean locationPermissionPending;
    private final ActivityResultLauncher<String[]> requestLocationPermission =
        registerForActivityResult(new ActivityResultContracts.RequestMultiplePermissions(), result -> {
            locationPermissionPending = false;
            finishLocation(Boolean.TRUE.equals(result.get(Manifest.permission.ACCESS_FINE_LOCATION)));
        });
    private final ExecutorService files=Executors.newSingleThreadExecutor();
    private boolean failed=false;
    @SuppressLint("SetJavaScriptEnabled")
    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        try {origin=WorkspacePolicy.normalize(getIntent().getStringExtra("url"),WorkspacePlugin.config(this).optBoolean("allowLanHttp",false));}catch(Exception e){finish();return;}
        ui=ActivityWorkspaceBinding.inflate(getLayoutInflater());setContentView(ui.getRoot());
        ViewCompat.setOnApplyWindowInsetsListener(ui.getRoot(),(v,insets)->{androidx.core.graphics.Insets bars=insets.getInsets(WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout());v.setPadding(bars.left,bars.top,bars.right,bars.bottom);return insets;});
        ui.address.setText(Uri.parse(origin).getAuthority());ui.connection.setOnClickListener(v->finish());ui.refresh.setOnClickListener(v->connect());ui.retry.setOnClickListener(v->connect());
        WebSettings settings=ui.web.getSettings();settings.setJavaScriptEnabled(true);settings.setDomStorageEnabled(true);settings.setGeolocationEnabled(true);settings.setAllowFileAccess(false);settings.setAllowContentAccess(true);settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);settings.setJavaScriptCanOpenWindowsAutomatically(false);settings.setSupportMultipleWindows(false);settings.setMediaPlaybackRequiresUserGesture(true);settings.setBuiltInZoomControls(true);settings.setDisplayZoomControls(false);
        CookieManager.getInstance().setAcceptCookie(true);CookieManager.getInstance().setAcceptThirdPartyCookies(ui.web,false);
        ui.web.setWebViewClient(new WebViewClient(){
            @Override public boolean shouldOverrideUrlLoading(WebView view,WebResourceRequest request){if(!request.isForMainFrame())return false;String url=request.getUrl().toString();if(WorkspacePolicy.sameOrigin(url,origin))return false;if(request.hasGesture())external(request.getUrl());return true;}
            @Override public void onPageStarted(WebView view,String url,android.graphics.Bitmap icon){finishLocation(false);ui.progress.setVisibility(View.VISIBLE);}
            @Override public void onPageFinished(WebView view,String url){ui.progress.setVisibility(View.GONE);if(!failed&&WorkspacePolicy.sameOrigin(url,origin))ui.unavailable.setVisibility(View.GONE);installDocumentActions();}
            @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){if(request.isForMainFrame())unavailable();}
            @Override public void onReceivedHttpError(WebView view,WebResourceRequest request,android.webkit.WebResourceResponse response){if(request.isForMainFrame()&&response.getStatusCode()>=500)unavailable();}
            @Override public void onReceivedSslError(WebView view,SslErrorHandler handler,SslError error){handler.cancel();unavailable();}
        });
        ui.web.setWebChromeClient(new WebChromeClient(){
            @Override public void onGeolocationPermissionsShowPrompt(String requestedOrigin, GeolocationPermissions.Callback callback) {
                if (!"https".equals(Uri.parse(requestedOrigin).getScheme()) ||
                    !WorkspacePolicy.sameOrigin(requestedOrigin, origin) || !WorkspacePolicy.sameOrigin(ui.web.getUrl(), origin) ||
                    locationPermissionPending || locationCallback != null) {
                    callback.invoke(requestedOrigin, false, false);
                    return;
                }
                locationOrigin = requestedOrigin;
                locationCallback = callback;
                locationPrompt = new AlertDialog.Builder(WorkspaceActivity.this)
                    .setMessage(R.string.plateora_attendance_location_request)
                    .setPositiveButton(android.R.string.ok, (dialog, which) -> {
                        locationPrompt = null;
                        if (checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) finishLocation(true);
                        else {
                            locationPermissionPending = true;
                            requestLocationPermission.launch(new String[] {Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION});
                        }
                    })
                    .setNegativeButton(android.R.string.cancel, (dialog, which) -> finishLocation(false))
                    .setOnCancelListener(dialog -> finishLocation(false))
                    .show();
            }
            @Override public void onGeolocationPermissionsHidePrompt() { finishLocation(false); }
            @Override public void onProgressChanged(WebView view,int progress){ui.progress.setProgress(progress);}
            @Override public boolean onJsAlert(WebView view,String url,String message,android.webkit.JsResult result){new androidx.appcompat.app.AlertDialog.Builder(WorkspaceActivity.this).setMessage(message).setPositiveButton(android.R.string.ok,(d,w)->result.confirm()).setOnCancelListener(d->result.cancel()).show();return true;}
            @Override public boolean onJsConfirm(WebView view,String url,String message,android.webkit.JsResult result){new androidx.appcompat.app.AlertDialog.Builder(WorkspaceActivity.this).setMessage(message).setPositiveButton(android.R.string.ok,(d,w)->result.confirm()).setNegativeButton(android.R.string.cancel,(d,w)->result.cancel()).setOnCancelListener(d->result.cancel()).show();return true;}
            @Override public boolean onShowFileChooser(WebView view,ValueCallback<Uri[]> callback,FileChooserParams params){if(filePicker!=null)filePicker.onReceiveValue(null);filePicker=callback;try{startActivityForResult(params.createIntent(),22);}catch(Exception error){filePicker.onReceiveValue(null);filePicker=null;return false;}return true;}
        });
        if(WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER))WebViewCompat.addWebMessageListener(ui.web,"PlateoraDocuments",Collections.singleton(origin),(view,message,source,isMainFrame,reply)->{if(!isMainFrame||!WorkspacePolicy.sameOrigin(source.toString(),origin))return;try{JSONObject data=new JSONObject(message.getData());if(data.optString("type").equals("print")){PrintManager manager=(PrintManager)getSystemService(PRINT_SERVICE);if(manager!=null)manager.print(getString(R.string.plateora_print),ui.web.createPrintDocumentAdapter("Plateora"),null);}else if(data.optString("type").equals("download"))saveExport(data);}catch(Exception error){Toast.makeText(this,R.string.plateora_file_unavailable,Toast.LENGTH_LONG).show();}});
        ui.web.setDownloadListener((url,agent,disposition,mime,size)->{if(!url.startsWith("blob:"))Toast.makeText(this,R.string.plateora_file_unavailable,Toast.LENGTH_LONG).show();});
        getOnBackPressedDispatcher().addCallback(this,new OnBackPressedCallback(true){@Override public void handleOnBackPressed(){if(ui.web.canGoBack())ui.web.goBack();else finish();}});
        connect();
    }
    private void finishLocation(boolean allowed) {
        GeolocationPermissions.Callback callback = locationCallback;
        String requested = locationOrigin;
        locationCallback = null;
        locationOrigin = null;
        if (locationPrompt != null) {
            locationPrompt.dismiss();
            locationPrompt = null;
        }
        if (callback != null) callback.invoke(requested, allowed && ui != null && WorkspacePolicy.sameOrigin(ui.web.getUrl(), origin), false);
    }
    private void connect(){failed=false;ui.unavailable.setVisibility(View.GONE);ui.web.loadUrl(origin+"/");}
    private void unavailable(){failed=true;ui.progress.setVisibility(View.GONE);ui.unavailable.setVisibility(View.VISIBLE);}
    private void external(Uri uri){if(!java.util.Arrays.asList("https","http","upi","tel","mailto").contains(uri.getScheme()))return;try{startActivity(new Intent(Intent.ACTION_VIEW,uri));}catch(Exception ignored){Toast.makeText(this,R.string.plateora_external_unavailable,Toast.LENGTH_LONG).show();}}
    private void installDocumentActions(){if(!WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)||!WorkspacePolicy.sameOrigin(ui.web.getUrl(),origin))return;ui.web.evaluateJavascript("(()=>{if(window.__plateoraDocuments)return;window.__plateoraDocuments=true;window.print=()=>PlateoraDocuments.postMessage(JSON.stringify({type:'print'}));document.addEventListener('click',async e=>{const a=e.target.closest?.('a[download]');if(!a||!a.href.startsWith('blob:'))return;e.preventDefault();const b=await fetch(a.href).then(r=>r.blob());if(b.size>12582912){alert('Use the desktop to export files larger than 12 MB.');return;}const r=new FileReader();r.onload=()=>PlateoraDocuments.postMessage(JSON.stringify({type:'download',name:a.download,mime:b.type,data:r.result.split(',')[1]}));r.readAsDataURL(b);},true);})()",null);}
    private void saveExport(JSONObject data){String encoded=data.optString("data"),rawName=data.optString("name","plateora-export.json"),mime=data.optString("mime","application/octet-stream");if(encoded.length()>16777216||!java.util.Arrays.asList("application/json","application/pdf","text/csv","text/plain","image/png","image/jpeg","application/octet-stream","text/csv;charset=utf-8;").contains(mime.toLowerCase(java.util.Locale.ROOT)))return;String name=rawName.replaceAll("[^a-zA-Z0-9._-]","_");if(name.isEmpty()||name.length()>100||name.startsWith("."))name="plateora-export.json";final String filename=name;files.execute(()->{try{byte[] bytes=android.util.Base64.decode(encoded,android.util.Base64.DEFAULT);File directory=new File(getCacheDir(),"exports/"+UUID.randomUUID());if(!directory.mkdirs())throw new java.io.IOException();File target=new File(directory,filename);try(FileOutputStream stream=new FileOutputStream(target)){stream.write(bytes);}Uri uri=FileProvider.getUriForFile(this,getPackageName()+".fileprovider",target);runOnUiThread(()->{if(isFinishing())return;Intent share=new Intent(Intent.ACTION_SEND);share.setType(mime);share.putExtra(Intent.EXTRA_STREAM,uri);share.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);startActivity(Intent.createChooser(share,getString(R.string.plateora_download_ready)));});}catch(Exception ignored){runOnUiThread(()->Toast.makeText(this,R.string.plateora_file_unavailable,Toast.LENGTH_LONG).show());}});}
    @Override protected void onActivityResult(int request,int result,Intent intent){super.onActivityResult(request,result,intent);if(request==22&&filePicker!=null){filePicker.onReceiveValue(WebChromeClient.FileChooserParams.parseResult(result,intent));filePicker=null;}}
    @Override protected void onPause(){super.onPause();CookieManager.getInstance().flush();}
    @Override protected void onDestroy(){finishLocation(false);if(filePicker!=null)filePicker.onReceiveValue(null);if(ui!=null){ui.web.stopLoading();ui.web.destroy();ui=null;}files.shutdownNow();super.onDestroy();}
}
