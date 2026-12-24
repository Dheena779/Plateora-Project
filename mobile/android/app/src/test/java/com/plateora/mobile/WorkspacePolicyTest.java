package com.plateora.mobile;
import org.junit.Test;
import static org.junit.Assert.*;
public class WorkspacePolicyTest {
    @Test public void acceptsHttpsAndNormalizesDefaultPorts(){assertEquals("https://plateora.example",WorkspacePolicy.normalize(" https://Plateora.example:443/ ",false));}
    @Test public void permitsPrivateHttpOnlyInPilot(){for(String host:new String[]{"10.0.0.1","192.168.1.4","172.16.0.4","172.31.255.254","127.0.0.1"})assertEquals("http://"+host+":4173",WorkspacePolicy.normalize("http://"+host+":4173",true));}
    @Test public void rejectsUnsafeAddresses(){for(String value:new String[]{"http://8.8.8.8","http://172.32.0.1","http://192.168.999.3","file:///tmp/test","javascript:alert(1)","https://user:pass@plateora.example","https://plateora.example/path","https://plateora.example?secret=1","https://plateora.example#test","https://0.0.0.0","https://plateora.example:0"}){try{WorkspacePolicy.normalize(value,true);fail(value);}catch(IllegalArgumentException expected){}}}
    @Test public void productionRejectsPrivateHttp(){try{WorkspacePolicy.normalize("http://192.168.1.4:4173",false);fail();}catch(IllegalArgumentException expected){}}
    @Test public void confinesNavigationToExactOrigin(){assertTrue(WorkspacePolicy.sameOrigin("https://plateora.example/api/orders","https://plateora.example"));assertFalse(WorkspacePolicy.sameOrigin("https://plateora.example.evil.test/","https://plateora.example"));assertFalse(WorkspacePolicy.sameOrigin("https://plateora.example:444/","https://plateora.example"));assertFalse(WorkspacePolicy.sameOrigin("http://plateora.example/","https://plateora.example"));}
}
