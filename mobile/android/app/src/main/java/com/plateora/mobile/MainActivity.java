package com.plateora.mobile;
import android.os.Bundle;
import com.getcapacitor.BridgeActivity;
public class MainActivity extends BridgeActivity {
    @Override protected void onCreate(Bundle state){registerPlugin(WorkspacePlugin.class);super.onCreate(state);}
}
