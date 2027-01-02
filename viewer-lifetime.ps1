param([Parameter(Mandatory=$true)][int]$ServerPid,[Parameter(Mandatory=$true)][string]$Root,[Parameter(Mandatory=$true)][string]$ProfileRoot,[switch]$TrackLaunchers)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Add-Type -ReferencedAssemblies 'System.Management.dll' -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading.Tasks;
public sealed class ViewerLifetime : IDisposable {
 public static Task<string> ReadCommand(){return Task.Run(()=>Console.ReadLine());}
 const uint STILL_ACTIVE=259;
 [StructLayout(LayoutKind.Sequential)] struct BasicLimits { public long PerProcess,PerJob; public uint Flags; public UIntPtr MinWorking,MaxWorking; public uint Active; public UIntPtr Affinity; public uint Priority,Scheduling; }
 [StructLayout(LayoutKind.Sequential)] struct IoCounters { public ulong ReadOps,WriteOps,OtherOps,ReadBytes,WriteBytes,OtherBytes; }
 [StructLayout(LayoutKind.Sequential)] struct ExtendedLimits { public BasicLimits Basic; public IoCounters Io; public UIntPtr ProcessMemory,JobMemory,PeakProcessMemory,PeakJobMemory; }
 [DllImport("kernel32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CreateJobObject(IntPtr attr,string name);
 [DllImport("kernel32.dll")] static extern bool SetInformationJobObject(IntPtr job,int type,IntPtr data,uint length);
 [DllImport("kernel32.dll")] static extern bool AssignProcessToJobObject(IntPtr job,IntPtr process);
 [DllImport("kernel32.dll")] static extern IntPtr OpenProcess(uint access,bool inherit,int pid);
 [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr process,out uint code);
 [DllImport("kernel32.dll")] static extern bool TerminateProcess(IntPtr process,uint code);
 [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr handle);
 [DllImport("shell32.dll",CharSet=CharSet.Unicode)] static extern IntPtr CommandLineToArgvW(string command,out int count);
 [DllImport("kernel32.dll")] static extern IntPtr LocalFree(IntPtr data);
 delegate bool EnumProc(IntPtr window,IntPtr data);
 [DllImport("user32.dll")] static extern bool EnumWindows(EnumProc callback,IntPtr data);
 [DllImport("user32.dll")] static extern bool IsWindowVisible(IntPtr window);
 [DllImport("user32.dll")] static extern uint GetWindowThreadProcessId(IntPtr window,out uint pid);
 [DllImport("user32.dll",CharSet=CharSet.Unicode)] static extern int GetClassName(IntPtr window,StringBuilder text,int length);
 readonly Dictionary<int,IntPtr> browsers=new Dictionary<int,IntPtr>();
 readonly Dictionary<int,IntPtr> helpers=new Dictionary<int,IntPtr>();
 IntPtr job; bool released;
 public ViewerLifetime(){job=CreateJobObject(IntPtr.Zero,null);if(job==IntPtr.Zero||!Limits(0x2000))throw new InvalidOperationException("Cannot create viewer process job");}
 bool Limits(uint flags){ExtendedLimits limits=new ExtendedLimits();limits.Basic.Flags=flags;int size=Marshal.SizeOf(typeof(ExtendedLimits));IntPtr data=Marshal.AllocHGlobal(size);try{Marshal.StructureToPtr(limits,data,false);return SetInformationJobObject(job,9,data,(uint)size);}finally{Marshal.FreeHGlobal(data);}}
 public static string[] Arguments(string command){if(String.IsNullOrEmpty(command))return new string[0];int count;IntPtr data=CommandLineToArgvW(command,out count);if(data==IntPtr.Zero)return new string[0];try{string[] args=new string[count];for(int i=0;i<count;i++)args[i]=Marshal.PtrToStringUni(Marshal.ReadIntPtr(data,i*IntPtr.Size));return args;}finally{LocalFree(data);}}
 static bool Under(string root,string value){try{root=Path.GetFullPath(root).TrimEnd('\\');value=Path.GetFullPath(value).TrimEnd('\\');return value.Equals(root,StringComparison.OrdinalIgnoreCase)||value.StartsWith(root+"\\",StringComparison.OrdinalIgnoreCase);}catch{return false;}}
 public static bool OwnBrowser(string command,string profile){foreach(string arg in Arguments(command)){if(arg.StartsWith("--user-data-dir=",StringComparison.OrdinalIgnoreCase)&&Under(profile,arg.Substring(16)))return true;if(arg.StartsWith("--database=",StringComparison.OrdinalIgnoreCase)&&Under(profile,arg.Substring(11)))return true;}return false;}
 public static string Script(string command){string[] args=Arguments(command);for(int i=0;i<args.Length-1;i++)if(args[i].Equals("-File",StringComparison.OrdinalIgnoreCase))try{return Path.GetFullPath(args[i+1]);}catch{return "";}return "";}
 static bool Alive(IntPtr process){uint code;return GetExitCodeProcess(process,out code)&&code==STILL_ACTIVE;}
 public bool HasBrowser(int pid){IntPtr handle;return browsers.TryGetValue(pid,out handle)&&Alive(handle);}
 public void Track(int pid,bool browser){if(pid<=0)return;var map=browser?browsers:helpers;IntPtr old;if(map.TryGetValue(pid,out old)){if(Alive(old))return;CloseHandle(old);map.Remove(pid);}IntPtr process=OpenProcess(0x101101,false,pid);if(process==IntPtr.Zero)process=OpenProcess(0x101001,false,pid);if(process==IntPtr.Zero)return;if(!Alive(process)){CloseHandle(process);return;}map.Add(pid,process);if(browser)AssignProcessToJobObject(job,process);}
 static void Prune(Dictionary<int,IntPtr> map){
  List<int> dead=null;
  foreach(var pair in map)if(!Alive(pair.Value)){
   if(dead==null)dead=new List<int>();
   dead.Add(pair.Key);
  }
  if(dead!=null)foreach(int id in dead){CloseHandle(map[id]);map.Remove(id);}
 }
 static bool Shell(string name){
  return String.Equals(name,"powershell.exe",StringComparison.OrdinalIgnoreCase)||String.Equals(name,"pwsh.exe",StringComparison.OrdinalIgnoreCase);
 }
 // Project just the four fields used to attribute a process to this viewer.
 // Keep the query and process traversal out of the PowerShell object pipeline.
 public void Scan(string root,string profile,int server,int self,bool launchers){
  Prune(browsers);Prune(helpers);
  var remaining=new Dictionary<int,int>();
  string updates=Path.Combine(root,".updates")+Path.DirectorySeparatorChar;
  string[] names={"launch.ps1","native-window.ps1","practice-app.ps1","gpt-browser.ps1"};
  const string query="SELECT ProcessId,ParentProcessId,Name,CommandLine FROM Win32_Process WHERE Name='chrome.exe' OR Name='msedge.exe' OR Name='chrome_crashpad_handler.exe' OR Name='crashpad_handler.exe' OR Name='powershell.exe' OR Name='pwsh.exe'";
  using(var search=new System.Management.ManagementObjectSearcher(query))
  using(var rows=search.Get()){
   foreach(System.Management.ManagementObject row in rows)using(row){
    int pid=Convert.ToInt32(row["ProcessId"]);
    if(pid==self||HasBrowser(pid)||helpers.ContainsKey(pid))continue;
    int parent=Convert.ToInt32(row["ParentProcessId"]);
    string command=row["CommandLine"] as string;
    if(Shell(row["Name"] as string)){
     string script=Script(command);
     if(script.StartsWith(updates,StringComparison.OrdinalIgnoreCase))continue;
     bool own=parent==server;
     if(!own && launchers)foreach(string name in names)
      if(String.Equals(script,Path.Combine(root,name),StringComparison.OrdinalIgnoreCase)){own=true;break;}
     if(own)Track(pid,false);
    }else if(OwnBrowser(command,profile))Track(pid,true);
    else remaining[pid]=parent;
   }
  }
  for(int depth=0;depth<6 && remaining.Count>0;depth++){
   var found=new List<int>();
   foreach(var pair in remaining)if(HasBrowser(pair.Value))found.Add(pair.Key);
   if(found.Count==0)break;
   foreach(int pid in found){remaining.Remove(pid);Track(pid,true);}
  }
 }
 public int Windows(){int count=0;EnumWindows(delegate(IntPtr window,IntPtr unused){uint pid;GetWindowThreadProcessId(window,out pid);if(HasBrowser((int)pid)&&IsWindowVisible(window)){StringBuilder name=new StringBuilder(128);GetClassName(window,name,128);if(name.ToString().StartsWith("Chrome_WidgetWin",StringComparison.Ordinal))count++;}return true;},IntPtr.Zero);return count;}
 public void Release(){if(!Limits(0))throw new InvalidOperationException("Cannot release viewer job");released=true;}
 public void Dispose(){foreach(IntPtr h in helpers.Values)TerminateProcess(h,0);if(!released){foreach(IntPtr h in browsers.Values)TerminateProcess(h,0);}if(job!=IntPtr.Zero){CloseHandle(job);job=IntPtr.Zero;}foreach(IntPtr h in browsers.Values)CloseHandle(h);foreach(IntPtr h in helpers.Values)CloseHandle(h);browsers.Clear();helpers.Clear();}
 // Retain the server process handle throughout the watch. A recycled PID
 // must not let a caller outlive the server that originally started it.
 sealed class ServerExit : System.Threading.WaitHandle {
  public ServerExit(int pid) {
   SafeWaitHandle=new Microsoft.Win32.SafeHandles.SafeWaitHandle(OpenProcess(0x100000,false,pid),true);
  }
 }
 static bool HandedOff(string path,int pid) {
  try {
   // This private marker is written as JSON.stringify({pid:process.pid}) by Node.
   const string prefix="{\"pid\":";
   string value=File.ReadAllText(path).Trim();
   int owner;
   return value.StartsWith(prefix,StringComparison.Ordinal)&&value.EndsWith("}",StringComparison.Ordinal)
    &&Int32.TryParse(value.Substring(prefix.Length,value.Length-prefix.Length-1),out owner)&&owner>0&&owner!=pid;
  }catch(IOException){return false;}catch(UnauthorizedAccessException){return false;}
 }
 public static void Run(int serverPid,string root,string profile,bool launchers) {
  root=Path.GetFullPath(root);profile=Path.GetFullPath(profile);
  string ownerPath=Path.Combine(profile,"lifetime-owner.json");
  int self=System.Diagnostics.Process.GetCurrentProcess().Id;
  using(var server=new ServerExit(serverPid))
  using(var scope=new ViewerLifetime()){
   bool seen=false,reported=false;
   var clock=System.Diagnostics.Stopwatch.StartNew();
   long scanAt=0;
   var input=ReadCommand();
   Console.WriteLine("{\"event\":\"ready\"}");
   for(;;) {
    bool stop=server.SafeWaitHandle.IsInvalid||server.WaitOne(0);
    if(input.IsCompleted) {
     string cmd=input.Result;
     if(cmd=="release") {
      scope.Release();Console.WriteLine("{\"event\":\"released\"}");return;
     }
     if(cmd==null||cmd=="close")stop=true;
     else input=ReadCommand();
    }
    if(stop||clock.ElapsedMilliseconds>=scanAt) {
     if(HandedOff(ownerPath,serverPid)){scope.Release();return;}
     try{scope.Scan(root,profile,serverPid,self,launchers);}
     catch(Exception){Console.Error.WriteLine("Viewer process scan unavailable.");}
     if(stop) {
      if(HandedOff(ownerPath,serverPid))scope.Release();
      return;
     }
     scanAt=clock.ElapsedMilliseconds+(clock.ElapsedMilliseconds<3500?900:seen?12000:5000);
    }
    if(scope.Windows()>0){seen=true;reported=false;}
    else if(seen&&!reported){Console.WriteLine("{\"event\":\"closed\"}");reported=true;}
    // Normal close comes from the session stream. Wake immediately on a
    // command or parent exit, retaining the visible-window fallback.
    System.Threading.WaitHandle.WaitAny(new System.Threading.WaitHandle[]{server,((IAsyncResult)input).AsyncWaitHandle},500);
   }
  }
 }
 public static int Main(string[] args) {
  int pid;
  if((args.Length!=3&&args.Length!=4)||!Int32.TryParse(args[0],out pid)||pid<=0||
     (args.Length==4&&args[3]!="--track-launchers"))return 2;
  Console.OutputEncoding=new UTF8Encoding(false);
  Run(pid,args[1],args[2],args.Length==4);
  return 0;
 }
}
'@
[ViewerLifetime]::Run($ServerPid,$Root,$ProfileRoot,[bool]$TrackLaunchers)
