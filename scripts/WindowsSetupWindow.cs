using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Reflection;
using System.Diagnostics;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed class SetupWindow : Form {
    internal static readonly Color Ink=Color.FromArgb(25,43,68), Muted=Color.FromArgb(91,108,131), Blue=Color.FromArgb(37,99,235), Line=Color.FromArgb(220,229,240);
    private readonly bool preview;
    private readonly BrandRail rail=new BrandRail();
    private readonly FlowLayoutPanel body=new FlowLayoutPanel();
    private readonly Label heading=new Label(),description=new Label(),error=new Label();
    private readonly Button next=new Button(),back=new Button(),cancel=new Button();
    private readonly ProgressBar progress=new ProgressBar();
    private readonly Label progressText=new Label(),progressPercent=new Label();
    private readonly string registeredRoot;
    private string selectedRoot,installedExecutable,tempFolder,lastFailure="";
    private bool desktop=true,launch=true,working=false,finalizing=false;
    private volatile bool cancelRequested=false;
    private int step=0;
    private long installedBytes=0,packageBytes=0;
    private System.Windows.Forms.Timer previewTimer;

    internal SetupWindow(bool previewOnly=false) {
        preview=previewOnly;
        Text=preview?"Plateora Setup · Design preview":"Plateora Setup";
        AutoScaleDimensions=new SizeF(96F,96F);AutoScaleMode=AutoScaleMode.Dpi;
        ClientSize=new Size(860,570);MinimumSize=new Size(740,540);StartPosition=FormStartPosition.CenterScreen;
        BackColor=Color.White;ForeColor=Ink;Font=new Font("Segoe UI",9.5F);MaximizeBox=false;
        try{using(Stream icon=Assembly.GetExecutingAssembly().GetManifestResourceStream("plateora.ico")){if(icon!=null)Icon=new Icon(icon);}}catch{}
        try{using(RegistryKey key=Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Uninstall\MALAR")){registeredRoot=key==null?null:key.GetValue("InstallLocation") as string;}}catch{}
        selectedRoot=String.IsNullOrEmpty(registeredRoot)?Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"Programs","Plateora"):registeredRoot;
        try{using(Stream stream=Assembly.GetExecutingAssembly().GetManifestResourceStream("bundle.json"))using(StreamReader reader=new StreamReader(stream)){string manifest=reader.ReadToEnd();Int64.TryParse(Regex.Match(manifest,"\"installedBytes\"\\s*:\\s*(\\d+)").Groups[1].Value,out installedBytes);Int64.TryParse(Regex.Match(manifest,"\"packageBytes\"\\s*:\\s*(\\d+)").Groups[1].Value,out packageBytes);}}catch{}
        if(!String.IsNullOrEmpty(registeredRoot)){try{string manifest=File.ReadAllText(Path.Combine(registeredRoot,"malar-install.json"));Match match=Regex.Match(manifest,"\"desktopShortcut\"\\s*:\\s*(true|false)",RegexOptions.IgnoreCase);if(match.Success)desktop=match.Groups[1].Value.ToLowerInvariant()=="true";}catch{}}
        TableLayoutPanel shell=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=2,RowCount=2,Margin=Padding.Empty};shell.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,214));shell.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));shell.RowStyles.Add(new RowStyle(SizeType.Percent,100));shell.RowStyles.Add(new RowStyle(SizeType.Absolute,76));
        rail.Dock=DockStyle.Fill;shell.Controls.Add(rail,0,0);shell.SetRowSpan(rail,2);
        TableLayoutPanel content=new TableLayoutPanel{Dock=DockStyle.Fill,ColumnCount=1,RowCount=4,Padding=new Padding(30,27,28,0)};content.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));content.RowStyles.Add(new RowStyle(SizeType.AutoSize));content.RowStyles.Add(new RowStyle(SizeType.AutoSize));content.RowStyles.Add(new RowStyle(SizeType.Percent,100));content.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        heading.Text="";heading.AutoSize=true;heading.Font=new Font("Segoe UI",21,FontStyle.Bold);heading.Margin=new Padding(0,0,0,8);
        description.AutoSize=true;description.ForeColor=Muted;description.Margin=new Padding(1,0,0,20);description.MaximumSize=new Size(520,0);
        body.Dock=DockStyle.Fill;body.FlowDirection=FlowDirection.TopDown;body.WrapContents=false;body.AutoScroll=true;body.Padding=new Padding(1,0,13,0);body.Margin=Padding.Empty;
        error.AutoSize=true;error.ForeColor=Color.FromArgb(170,38,55);error.Margin=new Padding(0,8,0,10);error.MaximumSize=new Size(520,0);error.AccessibleName="Setup error";
        content.Controls.Add(heading,0,0);content.Controls.Add(description,0,1);content.Controls.Add(body,0,2);content.Controls.Add(error,0,3);shell.Controls.Add(content,1,0);
        Panel footer=new Panel{Dock=DockStyle.Fill,Padding=new Padding(18,16,26,14)};footer.Paint+=(sender,e)=>e.Graphics.DrawLine(new Pen(Line),0,0,footer.Width,0);
        FlowLayoutPanel actions=new FlowLayoutPanel{Dock=DockStyle.Right,AutoSize=true,FlowDirection=FlowDirection.LeftToRight,WrapContents=false};StyleButton(back,false);StyleButton(cancel,false);StyleButton(next,true);back.Text="< &Back";cancel.Text="Cancel";back.Click+=(s,e)=>ShowStep(step==5?1:Math.Max(0,step-1));next.Click+=Next;cancel.Click+=(s,e)=>{if(working)RequestCancellation();else Close();};actions.Controls.AddRange(new Control[]{back,cancel,next});footer.Controls.Add(actions);shell.Controls.Add(footer,1,1);Controls.Add(shell);
        body.SizeChanged+=(s,e)=>SizeBody();content.SizeChanged+=(s,e)=>{heading.MaximumSize=new Size(Math.Max(200,content.ClientSize.Width-content.Padding.Horizontal),0);description.MaximumSize=heading.MaximumSize;error.MaximumSize=heading.MaximumSize;};
        AcceptButton=next;CancelButton=cancel;
        FormClosing+=(s,e)=>{if(working){e.Cancel=true;RequestCancellation();}};
        Shown+=(s,e)=>{Rectangle area=Screen.FromControl(this).WorkingArea;if(Height>area.Height-30){MinimumSize=new Size(600,Math.Min(480,area.Height-30));Height=area.Height-30;}if(Width>area.Width-30)Width=area.Width-30;SizeBody();};
        ShowStep(0);
    }
    private static void StyleButton(Button button,bool primary){button.AutoSize=false;button.Size=new Size(106,38);button.Margin=new Padding(8,0,0,0);button.FlatStyle=FlatStyle.Flat;button.FlatAppearance.BorderColor=primary?Blue:Line;button.BackColor=primary?Blue:Color.White;button.ForeColor=primary?Color.White:Ink;button.Font=new Font("Segoe UI",9.5F,primary?FontStyle.Bold:FontStyle.Regular);button.Cursor=Cursors.Hand;button.UseVisualStyleBackColor=false;}
    private Label TextBlock(string text,bool strong=false){return new Label{Text=text,AutoSize=true,MaximumSize=new Size(520,0),ForeColor=strong?Ink:Muted,Font=new Font("Segoe UI",strong?10F:9.5F,strong?FontStyle.Bold:FontStyle.Regular),Margin=new Padding(0,0,0,14)};}
    private void Add(Control control){body.Controls.Add(control);SizeBody();}
    private void SizeBody(){int width=Math.Max(180,body.ClientSize.Width-body.Padding.Horizontal-4);foreach(Control control in body.Controls){control.Width=width;Label label=control as Label;if(label!=null)label.MaximumSize=new Size(width,0);}body.PerformLayout();}
    private Panel Note(string title,string text){TableLayoutPanel card=new TableLayoutPanel{ColumnCount=1,AutoSize=true,BackColor=Color.FromArgb(241,246,255),Padding=new Padding(16),Margin=new Padding(0,3,0,18)};Label a=TextBlock(title,true),b=TextBlock(text);a.Margin=new Padding(0,0,0,7);b.Margin=Padding.Empty;a.Dock=b.Dock=DockStyle.Fill;card.Controls.Add(a);card.Controls.Add(b);return card;}
    private string SpaceText(){return installedBytes>0?Math.Ceiling(installedBytes/1048576.0).ToString("N0")+" MB":"Approximately 800 MB";}
    private static string SafeBrowseStart(string path){try{if(Directory.Exists(path))return path;string parent=Path.GetDirectoryName(path);if(Directory.Exists(parent))return parent;}catch{}return Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);}
    private void ShowStep(int value){
        step=value;error.Text="";body.SuspendLayout();while(body.Controls.Count>0){Control old=body.Controls[0];body.Controls.Remove(old);if(old!=progress&&old!=progressText&&old!=progressPercent)old.Dispose();}
        rail.CurrentStep=value;rail.Invalidate();back.Visible=value==1||value==2;back.Enabled=!working;cancel.Visible=value!=4;cancel.Enabled=!working||!finalizing;next.Visible=value!=3;next.Enabled=value!=3;next.Text=value==2?"&Install":value==4?"&Finish":value==5?"&Retry":"&Next >";
        if(value==0){heading.Text=String.IsNullOrEmpty(registeredRoot)?"Welcome to Plateora":"Update Plateora";description.Text="Your restaurant workspace, ready for Windows.";Add(Note("Everything your restaurant needs","Billing and table orders. Kitchen tickets and counter service. Your daily operations in one workspace."));Add(TextBlock("Setup will guide you through installing Plateora on this computer."));Add(TextBlock("Your restaurant records stay in their own data folder and are kept when you update or uninstall."));Add(TextBlock("Windows 10 / 11 · 64-bit · Version "+SetupVersion.Value));}
        else if(value==1){heading.Text="Choose your setup";description.Text="Choose your install location and shortcuts.";Add(TextBlock("Install location",true));TableLayoutPanel location=new TableLayoutPanel{ColumnCount=2,Height=42,Margin=new Padding(0,0,0,10)};location.ColumnStyles.Add(new ColumnStyle(SizeType.Percent,100));location.ColumnStyles.Add(new ColumnStyle(SizeType.Absolute,88));TextBox path=new TextBox{Text=selectedRoot,Dock=DockStyle.Fill,ReadOnly=!String.IsNullOrEmpty(registeredRoot),AccessibleName="Installation folder",Margin=new Padding(0,4,10,0)};path.TextChanged+=(s,e)=>selectedRoot=path.Text;Button browse=new Button{Text="&Browse…",Dock=DockStyle.Top,Height=32,Enabled=String.IsNullOrEmpty(registeredRoot),AccessibleName="Browse install location"};browse.Click+=(s,e)=>{using(FolderBrowserDialog chooser=new FolderBrowserDialog{Description="Choose where to put the Plateora application folder.",SelectedPath=SafeBrowseStart(selectedRoot),ShowNewFolderButton=true}){if(chooser.ShowDialog(this)==DialogResult.OK)path.Text=String.Equals(Path.GetFileName(chooser.SelectedPath),"Plateora",StringComparison.OrdinalIgnoreCase)?chooser.SelectedPath:Path.Combine(chooser.SelectedPath,"Plateora");}};location.Controls.Add(path,0,0);location.Controls.Add(browse,1,0);Add(location);if(!String.IsNullOrEmpty(registeredRoot))Add(TextBlock("An existing installation was found. Setup will update it in the same location."));Add(TextBlock("Application size: "+SpaceText()+" · A Start menu shortcut is included."));CheckBox shortcut=new CheckBox{Text="Create a Desktop shortcut",Checked=desktop,AutoSize=true,AccessibleName="Create a Desktop shortcut",Margin=new Padding(0,6,0,22)};shortcut.CheckedChanged+=(s,e)=>desktop=shortcut.Checked;Add(shortcut);Add(Note("Your restaurant data stays safe","Accounts, bills and settings are kept when you update or uninstall."));}
        else if(value==2){heading.Text="Ready to install";description.Text="Review your choices, then select Install.";Add(TextBlock("Install location",true));Add(TextBlock(selectedRoot));Add(TextBlock("Shortcuts",true));Add(TextBlock(desktop?"Start menu and Desktop":"Start menu only"));Add(TextBlock("Version "+SetupVersion.Value+" · "+SpaceText()+" required"));Add(Note("Before you begin","Close Plateora if it is running. Your existing restaurant database will be kept."));}
        else if(value==3){heading.Text="Installing Plateora";description.Text="You can keep working while setup prepares your application.";progress.Minimum=0;progress.Maximum=100;progress.Value=0;progress.Height=12;progress.Style=ProgressBarStyle.Continuous;progress.Margin=new Padding(0,28,0,18);progressText.Text="Preparing installation…";progressText.AutoSize=true;progressText.Margin=new Padding(0,12,0,8);progressPercent.Text="0%";progressPercent.AutoSize=true;progressPercent.ForeColor=Blue;progressPercent.Font=new Font("Segoe UI",24,FontStyle.Bold);Add(progressPercent);Add(progress);Add(progressText);Add(TextBlock("Your restaurant records remain in their separate data folder."));}
        else if(value==4){heading.Text="Plateora is ready";description.Text="Installation completed successfully.";Add(Note("You are all set","Open Plateora from the Start menu"+(desktop?" or your Desktop.":".")));CheckBox open=new CheckBox{Text="Launch Plateora when setup closes",Checked=launch,AutoSize=true,AccessibleName="Launch Plateora when setup closes",Margin=new Padding(0,10,0,24)};open.CheckedChanged+=(s,e)=>launch=open.Checked;Add(open);Add(TextBlock("Sign in with the credentials provided by your application administrator. First-time desktop setup requires your restaurant licence."));}
        else {heading.Text=cancelRequested?"Installation cancelled":"Setup needs your attention";description.Text="Your previous application version and restaurant data have been kept.";TextBox detail=new TextBox{Text=lastFailure,Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Vertical,Height=110,BorderStyle=BorderStyle.FixedSingle,AccessibleName="Installation error details",BackColor=Color.FromArgb(255,247,247),ForeColor=Color.FromArgb(155,32,49),Margin=new Padding(0,6,0,22)};Add(detail);Add(TextBlock("Resolve the issue and choose Retry, or close setup and try again later."));back.Visible=true;}
        if(body.Controls.Count>0){Control last=body.Controls[body.Controls.Count-1];last.Margin=new Padding(last.Margin.Left,last.Margin.Top,last.Margin.Right,0);}body.ResumeLayout();SizeBody();next.AccessibleName=next.Text.Replace("&","");next.Focus();
    }
    private void Next(object sender,EventArgs args){
        if(working)return;
        if(step==0){ShowStep(1);return;}
        if(step==1){try{selectedRoot=ValidateRoot(selectedRoot);ShowStep(2);}catch(Exception e){error.Text=e.Message;}return;}
        if(step==2||step==5){Install();return;}
        if(step==4){if(launch&&!preview)try{if(String.IsNullOrEmpty(installedExecutable)||!File.Exists(installedExecutable))throw new IOException("The application could not be located. Open Plateora from your Start menu.");Process.Start(new ProcessStartInfo(installedExecutable){UseShellExecute=true,WorkingDirectory=Path.GetDirectoryName(installedExecutable)});}catch(Exception e){error.Text="Plateora was installed, but could not be opened: "+e.Message;launch=false;return;}Close();}
    }
    internal static string ValidateRoot(string input){
        if(String.IsNullOrWhiteSpace(input)||!Regex.IsMatch(input,@"^[A-Za-z]:[\\/]")||input.IndexOfAny(new char[]{'"','|','<','>','*','?'})>=0)throw new ArgumentException("Choose a valid folder on a local Windows drive.");
        string root=Path.GetFullPath(input).TrimEnd('\\');if(!String.Equals(Path.GetFileName(root),"Plateora",StringComparison.OrdinalIgnoreCase)&&!String.Equals(Path.GetFileName(root),"MALAR",StringComparison.OrdinalIgnoreCase))throw new ArgumentException("The installation folder must be named Plateora. Use Browse to choose its parent folder.");
        foreach(string blocked in new string[]{Environment.GetFolderPath(Environment.SpecialFolder.Windows),Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles),Environment.GetFolderPath(Environment.SpecialFolder.ProgramFilesX86),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"MALAR"),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"Plateora")})if(!String.IsNullOrEmpty(blocked)&&(root.Equals(blocked,StringComparison.OrdinalIgnoreCase)||root.StartsWith(blocked.TrimEnd('\\')+"\\",StringComparison.OrdinalIgnoreCase)))throw new ArgumentException("Choose a folder outside Windows, Program Files and the Plateora restaurant-data folder.");
        for(string parent=root;!String.IsNullOrEmpty(parent);parent=Path.GetDirectoryName(parent))if(Directory.Exists(parent)&&(File.GetAttributes(parent)&FileAttributes.ReparsePoint)!=0)throw new ArgumentException("Choose a folder without symbolic links or directory junctions.");
        if(Directory.Exists(root)&&Directory.GetFileSystemEntries(root).Length>0&&!File.Exists(Path.Combine(root,"malar-install.json")))throw new ArgumentException("This folder contains other files. Choose an empty Plateora folder.");return root;
    }
    private void CheckSpace(){if(!Environment.Is64BitOperatingSystem)throw new InvalidOperationException("Plateora requires 64-bit Windows 10 or Windows 11.");if(!preview){DriveInfo drive=new DriveInfo(Path.GetPathRoot(selectedRoot));bool sameDrive=String.Equals(Path.GetPathRoot(selectedRoot),Path.GetPathRoot(Path.GetTempPath()),StringComparison.OrdinalIgnoreCase);if(drive.AvailableFreeSpace<installedBytes+(sameDrive?packageBytes:0)+100*1048576L)throw new IOException("There is not enough free space in the installation location. Choose another drive or free some space.");DriveInfo temp=new DriveInfo(Path.GetPathRoot(Path.GetTempPath()));if(temp.AvailableFreeSpace<packageBytes+100*1048576L)throw new IOException("Free some space on the Windows temporary-files drive, then try again.");}}
    private void RequestCancellation(){if(finalizing||cancelRequested)return;if(MessageBox.Show(this,"Cancel installation? Your previous version and restaurant data will be kept.","Plateora Setup",MessageBoxButtons.YesNo,MessageBoxIcon.Question)!=DialogResult.Yes)return;cancelRequested=true;cancel.Enabled=false;progressText.Text="Cancelling safely…";if(tempFolder!=null)try{File.WriteAllText(Path.Combine(tempFolder,"cancel.request"),"cancel");}catch{}}
    private void UpdateProgress(int percent,string message){if(IsDisposed)return;BeginInvoke((Action)(()=>{if(IsDisposed||step!=3)return;progress.Value=Math.Max(progress.Value,Math.Max(0,Math.Min(100,percent)));progressPercent.Text=progress.Value+"%";if(!cancelRequested)progressText.Text=message;if(percent>=90){finalizing=true;cancel.Enabled=false;}}));}
    private async void Install(){
        try{selectedRoot=ValidateRoot(selectedRoot);CheckSpace();}catch(Exception e){error.Text=e.Message;return;}
        working=true;finalizing=false;cancelRequested=false;ShowStep(3);back.Visible=false;
        if(preview){previewTimer=new System.Windows.Forms.Timer{Interval=140};previewTimer.Tick+=(s,e)=>{if(cancelRequested){previewTimer.Stop();previewTimer.Dispose();working=false;lastFailure="Installation cancelled. No application files were changed.";ShowStep(5);return;}int value=Math.Min(100,progress.Value+10);progress.Value=value;progressPercent.Text=value+"%";progressText.Text="Design preview — simulating installation";if(value==100){previewTimer.Stop();previewTimer.Dispose();working=false;ShowStep(4);}};previewTimer.Start();return;}
        try{
            await Task.Run(()=>{
                UpdateProgress(2,"Preparing application package");tempFolder=SetupProgram.ExtractPayload();if(cancelRequested)throw new OperationCanceledException("Installation cancelled before any application files were changed.");
                UpdateProgress(10,"Verifying application files");SetupProgram.Verify(tempFolder);if(cancelRequested)throw new OperationCanceledException("Installation cancelled before any application files were changed.");
                string arguments="-NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File \""+Path.Combine(tempFolder,"Install-Plateora.ps1")+"\" -InstallRoot \""+selectedRoot+"\" -CancelFile \""+Path.Combine(tempFolder,"cancel.request")+"\""+(desktop?"":" -NoDesktopShortcut");
                ProcessStartInfo info=new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.System),@"WindowsPowerShell\v1.0\powershell.exe"),arguments){UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=tempFolder,RedirectStandardOutput=true,RedirectStandardError=true,StandardOutputEncoding=Encoding.UTF8,StandardErrorEncoding=Encoding.UTF8};
                StringBuilder stderr=new StringBuilder();string failure=null;
                using(Process process=new Process{StartInfo=info}){
                    process.OutputDataReceived+=(s,e)=>{if(e.Data==null)return;if(e.Data.StartsWith("MALAR_PROGRESS|")){string[] parts=e.Data.Split(new char[]{'|'},3);int value;if(parts.Length==3&&Int32.TryParse(parts[1],out value))UpdateProgress(value,parts[2]);}else if(e.Data.StartsWith("MALAR_ERROR|"))failure=e.Data.Substring(12);else if(e.Data.StartsWith("MALAR_INSTALLED|"))installedExecutable=e.Data.Substring(16);};
                    process.ErrorDataReceived+=(s,e)=>{if(e.Data!=null&&stderr.Length<4000)stderr.AppendLine(e.Data);};process.Start();process.BeginOutputReadLine();process.BeginErrorReadLine();process.WaitForExit();if(process.ExitCode!=0){if(process.ExitCode==1602)throw new OperationCanceledException(failure??"Installation cancelled.");throw new IOException(failure??(stderr.Length>0?stderr.ToString():"Installation could not finish. Check the selected folder and close Plateora, then try again."));}
                }
            });working=false;cancelRequested=false;ShowStep(4);
        }catch(Exception e){lastFailure=e.Message;working=false;ShowStep(5);}finally{SetupProgram.Clean(tempFolder);tempFolder=null;}
    }
    internal static int VerifyWizard(string[] args){
        string output=null,directory=null;foreach(string arg in args){if(arg.StartsWith("--verification-output="))output=arg.Substring(22);if(arg.StartsWith("--preview-directory="))directory=arg.Substring(20);}
        try{
            if(String.IsNullOrEmpty(output)||!Path.IsPathRooted(output)||String.IsNullOrEmpty(directory)||!Path.IsPathRooted(directory))throw new ArgumentException("Wizard verification needs absolute output and preview-directory paths.");Directory.CreateDirectory(directory);
            using(SetupWindow window=new SetupWindow(true)){
                window.Show();Application.DoEvents();using(Bitmap bitmap=new Bitmap(window.Width,window.Height)){window.DrawToBitmap(bitmap,new Rectangle(Point.Empty,bitmap.Size));bitmap.Save(Path.Combine(directory,"wizard-native-welcome.png"));}window.Next(null,EventArgs.Empty);if(window.step!=1)throw new Exception("Welcome Next did not open install options.");window.desktop=false;window.Next(null,EventArgs.Empty);if(window.step!=2)throw new Exception("Options Next did not open review.");window.ShowStep(1);if(window.desktop)throw new Exception("Back navigation lost the shortcut choice.");window.ShowStep(2);window.Next(null,EventArgs.Empty);DateTime deadline=DateTime.Now.AddSeconds(10);while(window.working&&DateTime.Now<deadline){Application.DoEvents();System.Threading.Thread.Sleep(20);}if(window.step!=4)throw new Exception("Preview installation did not reach Finish.");window.launch=false;window.ShowStep(2);window.Install();window.cancelRequested=true;deadline=DateTime.Now.AddSeconds(5);while(window.working&&DateTime.Now<deadline){Application.DoEvents();System.Threading.Thread.Sleep(20);}if(window.step!=5)throw new Exception("Preview cancellation did not reach a safe stopped state.");window.back.PerformClick();if(window.step!=1)throw new Exception("Back from an interrupted install did not return to options.");window.cancelRequested=false;
                foreach(Size size in new Size[]{new Size(860,570),new Size(740,540)}){
                    float dpi=window.DeviceDpi/96F;window.ClientSize=new Size((int)(size.Width*dpi),(int)(size.Height*dpi));Application.DoEvents();foreach(int stage in new int[]{0,1,2,3,4,5}){window.lastFailure="Close Plateora, then choose Retry. Your previous version and restaurant data have been kept.";window.ShowStep(stage);if(stage==3){window.progress.Value=62;window.progressPercent.Text="62%";window.progressText.Text="Copying application files";}Application.DoEvents();Rectangle action=window.RectangleToClient(window.next.RectangleToScreen(window.next.ClientRectangle));if(window.next.Visible&&!window.ClientRectangle.Contains(action))throw new Exception("The primary action is outside the window.");using(Bitmap bitmap=new Bitmap(window.Width,window.Height)){window.DrawToBitmap(bitmap,new Rectangle(Point.Empty,bitmap.Size));bitmap.Save(Path.Combine(directory,"wizard-"+size.Width+"-step-"+stage+".png"));}}
                }window.working=false;window.Close();
            }
            foreach(string invalid in new string[]{@"C:\",@"relative\MALAR",Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"MALAR"),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData),"Plateora"),Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"MALAR")}){bool rejected=false;try{ValidateRoot(invalid);}catch{rejected=true;}if(!rejected)throw new Exception("An unsafe install path was accepted.");}
            File.WriteAllText(output,"{\"ok\":true,\"wizardNavigation\":true,\"choicesPreserved\":true,\"finishReached\":true,\"cancelAndBack\":true,\"screenshots\":13,\"unsafePathsRejected\":true,\"installationPerformed\":false}");return 0;
        }catch(Exception e){if(output!=null)File.WriteAllText(output,"{\"ok\":false,\"error\":\""+e.Message.Replace("\\","\\\\").Replace("\"","\\\"").Replace("\r"," ").Replace("\n"," ")+"\"}");return 1;}
    }
}
internal sealed class BrandRail:Panel {
    internal int CurrentStep;
    internal BrandRail(){DoubleBuffered=true;BackColor=Color.FromArgb(18,48,92);}

    protected override void OnPaint(PaintEventArgs e) {
        base.OnPaint(e);
        float scale = DeviceDpi / 96F;
        Form host = FindForm();
        PaintRail(e.Graphics, scale, Height / scale, CurrentStep, host == null ? null : host.Icon);
    }

    internal static void PaintRail(Graphics graphics, float scale, float height, int currentStep, Icon brandIcon = null) {
        GraphicsState state = graphics.Save();
        try {
            graphics.ScaleTransform(scale, scale);
            graphics.SmoothingMode = SmoothingMode.AntiAlias;
            using (FontFamily family = new FontFamily("Segoe UI"))
            using (StringFormat typographic = StringFormat.GenericTypographic)
            using (Font small = new Font(family, 8.5F))
            using (Brush pale = new SolidBrush(Color.FromArgb(171, 195, 229)))
            using (Brush inactiveText = new SolidBrush(Color.FromArgb(180, 203, 234)))
            using (Brush inactiveCircle = new SolidBrush(Color.FromArgb(40, 72, 118)))
            using (Brush activeNumber = new SolidBrush(Color.FromArgb(18, 48, 92)))
            using (StringFormat stepLabel = new StringFormat { LineAlignment = StringAlignment.Center }) {
                PaintBrand(graphics, family, typographic, brandIcon);
                graphics.DrawString("WINDOWS SETUP", small, pale, 25, 85);
                string[] steps = { "Welcome", "Install options", "Ready to install", "Installing", "Finish" };
                for (int i = 0; i < steps.Length; i++) {
                    float y = 153 + i * 44;
                    bool active = i == currentStep || (currentStep == 5 && i == 3);
                    RectangleF circle = new RectangleF(25, y, 24, 24);
                    graphics.FillEllipse(active ? Brushes.White : inactiveCircle, circle);
                    using (GraphicsPath digit = new GraphicsPath()) {
                        digit.AddString((i + 1).ToString(), family, (int)FontStyle.Bold, 15F, PointF.Empty, typographic);
                        // Center the visible glyph inside the circle even when its font bearings are uneven.
                        RectangleF bounds = digit.GetBounds();
                        Translate(digit, circle.X + (circle.Width - bounds.Width) / 2F - bounds.X,
                            circle.Y + (circle.Height - bounds.Height) / 2F - bounds.Y);
                        graphics.FillPath(active ? activeNumber : inactiveText, digit);
                    }
                    graphics.DrawString(steps[i], small, active ? Brushes.White : inactiveText,
                        new RectangleF(60, y, 144, circle.Height), stepLabel);
                }
                graphics.DrawString("Restaurant\nmanagement software", small, pale, 25, height - 83);
                graphics.DrawString("Version " + SetupVersion.Value, small, pale, 25, height - 36);
            }
        } finally {
            graphics.Restore(state);
        }
    }

    private static void PaintBrand(Graphics graphics, FontFamily family, StringFormat typographic, Icon icon) {
        Rectangle mark = new Rectangle(25, 31, 34, 34);
        if (icon != null) graphics.DrawIcon(icon, mark);
        using (GraphicsPath word = new GraphicsPath()) {
            word.AddString("Plateora", family, (int)FontStyle.Bold, 31F, PointF.Empty, typographic);
            RectangleF bounds = word.GetBounds();
            Translate(word, mark.Right + 8 - bounds.Left, mark.Y + (mark.Height - bounds.Height) / 2F - bounds.Top);
            graphics.FillPath(Brushes.White, word);
        }
    }

    private static void Translate(GraphicsPath path, float x, float y) {
        using (Matrix transform = new Matrix()) {
            transform.Translate(x, y);
            path.Transform(transform);
        }
    }
}
