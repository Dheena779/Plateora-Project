using System;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Diagnostics;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("Plateora Setup")]
[assembly: AssemblyProduct("Plateora")]
[assembly: AssemblyCopyright("Copyright © 2026 Plateora")]
internal static class SetupProgram {
    internal static readonly string[] Files={"Plateora.zip","Install-Plateora.ps1","Uninstall-Plateora.ps1","SetupPaths.ps1","bundle.json"};
    [STAThread] private static int Main(string[] args) {
        AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
        AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
        if(Array.IndexOf(args,"--verify-package")>=0) {
            string output=null;
            foreach(string arg in args)if(arg.StartsWith("--verification-output="))output=arg.Substring(22);
            string temp=null;
            try {
                temp=ExtractPayload(); Verify(temp);
                if(output!=null && Path.IsPathRooted(output))File.WriteAllText(output,"{\"ok\":true,\"version\":\""+SetupVersion.Value+"\",\"bundleHashVerified\":true,\"requiredApplicationFiles\":true,\"installationPerformed\":false}");
                return 0;
            } catch(Exception error) {
                if(output!=null && Path.IsPathRooted(output))File.WriteAllText(output,"{\"ok\":false,\"error\":\""+error.Message.Replace("\\","\\\\").Replace("\"","\\\"").Replace("\r"," ").Replace("\n"," ")+"\"}");
                return 1;
            } finally {Clean(temp);}
        }
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        if(Array.IndexOf(args,"--verify-wizard")>=0)return SetupWindow.VerifyWizard(args);
        if(Array.IndexOf(args,"--preview-wizard")>=0){Application.Run(new SetupWindow(true));return 0;}
#if WIZARD_PREVIEW
        Application.Run(new SetupWindow(true));
#else
        Application.Run(new SetupWindow());
#endif
        return 0;
    }
    internal static string ExtractPayload() {
        string folder=Path.Combine(Path.GetTempPath(),"PLATEORA-setup-"+Guid.NewGuid().ToString("N").Substring(0,8));
        Directory.CreateDirectory(folder);
        try {
        foreach(string name in Files) {
            using(Stream source=Assembly.GetExecutingAssembly().GetManifestResourceStream(name)) {
                if(source==null)throw new InvalidDataException("A setup resource is missing: "+name);
                using(FileStream target=File.Create(Path.Combine(folder,name)))source.CopyTo(target);
            }
        }
        return folder;
        } catch {Clean(folder);throw;}
    }
    internal static void Verify(string folder) {
        string bundleVersion=Regex.Match(File.ReadAllText(Path.Combine(folder,"bundle.json")),"\"version\"\\s*:\\s*\"([^\"]+)\"").Groups[1].Value;
        if(bundleVersion!=SetupVersion.Value)throw new InvalidDataException("The setup and application package versions do not match.");
        string expected=Regex.Match(File.ReadAllText(Path.Combine(folder,"bundle.json")),"\"sha256\"\\s*:\\s*\"([a-fA-F0-9]{64})\"").Groups[1].Value;
        string actual;
        using(SHA256 hash=SHA256.Create())using(FileStream zip=File.OpenRead(Path.Combine(folder,"Plateora.zip")))actual=BitConverter.ToString(hash.ComputeHash(zip)).Replace("-","");
        if(!String.Equals(expected,actual,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("The application package failed its integrity check.");
        string[] required={"Plateora.exe","resources/runtime/node.exe","resources/app/server/app.mjs","resources/app/server/desktop-service.json","resources/app/package.json","resources/app/server/receipt-ocr.ps1","resources/app/server/receipt-ocr.mjs","resources/app/server/receipt-ocr-fallback.mjs","resources/app/server/receipt-ocr-recovery.mjs","resources/app/server/receipt-parser.mjs","resources/app/server/purchase-bills.mjs","resources/app/node_modules/tesseract.js/src/index.js","resources/app/node_modules/@tesseract.js-data/eng/4.0.0/eng.traineddata.gz","resources/app/ocr-manifest.json","resources/app/dist/index.html","resources/app.asar"};
        using(ZipArchive archive=ZipFile.OpenRead(Path.Combine(folder,"Plateora.zip"))) {
            foreach(string name in required)if(archive.GetEntry(name)==null && archive.GetEntry(name.Replace('/', '\\'))==null)throw new InvalidDataException("An application file is missing: "+name);
            ZipArchiveEntry backend=archive.GetEntry("resources/app/package.json")??archive.GetEntry("resources\\app\\package.json");
            using(StreamReader reader=new StreamReader(backend.Open()))if(Regex.Match(reader.ReadToEnd(),"\"version\"\\s*:\\s*\"([^\"]+)\"").Groups[1].Value!=SetupVersion.Value)throw new InvalidDataException("The bundled application version does not match setup.");
            string root=Path.GetFullPath(Path.Combine(folder,"check"))+Path.DirectorySeparatorChar;
            foreach(ZipArchiveEntry entry in archive.Entries)if(!Path.GetFullPath(Path.Combine(root,entry.FullName)).StartsWith(root,StringComparison.OrdinalIgnoreCase))throw new InvalidDataException("An application archive path is invalid.");
        }
    }
    internal static void Clean(string folder) {
        if(folder==null)return;
        string actual=Path.GetFullPath(folder),allowed=Path.GetFullPath(Path.GetTempPath()).TrimEnd(Path.DirectorySeparatorChar);
        if(String.Equals(Path.GetDirectoryName(actual),allowed,StringComparison.OrdinalIgnoreCase)&&Regex.IsMatch(Path.GetFileName(actual),"^PLATEORA-setup-[a-f0-9]{8}$"))try{Directory.Delete(actual,true);}catch{}
    }
}
