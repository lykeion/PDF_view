param([Parameter(Mandatory=$true)][int]$ServerPid,[Parameter(Mandatory=$true)][string]$Root,[Parameter(Mandatory=$true)][string]$ProfileRoot,[switch]$TrackLaunchers)
$ErrorActionPreference='Stop'
[Console]::OutputEncoding=[Text.UTF8Encoding]::new($false)
Import-Module (Join-Path $PSHOME 'Modules\CimCmdlets\CimCmdlets.psd1')
Add-Type @'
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
 public int Windows(){int count=0;EnumWindows(delegate(IntPtr window,IntPtr unused){uint pid;GetWindowThreadProcessId(window,out pid);if(HasBrowser((int)pid)&&IsWindowVisible(window)){StringBuilder name=new StringBuilder(128);GetClassName(window,name,128);if(name.ToString().StartsWith("Chrome_WidgetWin",StringComparison.Ordinal))count++;}return true;},IntPtr.Zero);return count;}
 public void Release(){if(!Limits(0))throw new InvalidOperationException("Cannot release viewer job");released=true;}
 public void Dispose(){foreach(IntPtr h in helpers.Values)TerminateProcess(h,0);if(!released){foreach(IntPtr h in browsers.Values)TerminateProcess(h,0);}if(job!=IntPtr.Zero){CloseHandle(job);job=IntPtr.Zero;}foreach(IntPtr h in browsers.Values)CloseHandle(h);foreach(IntPtr h in helpers.Values)CloseHandle(h);browsers.Clear();helpers.Clear();}
}
'@
$scope=$null
try {
 $Root=[IO.Path]::GetFullPath($Root);$ProfileRoot=[IO.Path]::GetFullPath($ProfileRoot)
 $server=Get-Process -Id $ServerPid -ErrorAction SilentlyContinue;$start=if($server){$server.StartTime.ToUniversalTime().Ticks}else{0}
 $scope=[ViewerLifetime]::new();$inputTask=[ViewerLifetime]::ReadCommand();$lastScan=[DateTime]::MinValue;$seenWindow=$false;$reportedClosed=$false
 [Console]::WriteLine('{"event":"ready"}')
 while($true){
  try{$ownerPath=Join-Path $ProfileRoot 'lifetime-owner.json';if(Test-Path -LiteralPath $ownerPath){$owner=[IO.File]::ReadAllText($ownerPath)|ConvertFrom-Json;if($owner.pid -ne $ServerPid){$scope.Release();break}}}catch{}
  $shouldClose=$false
  if($inputTask.IsCompleted){$command=$inputTask.Result;if($command -eq 'release'){$scope.Release();[Console]::WriteLine('{"event":"released"}');break};if($null -eq $command -or $command -eq 'close'){$shouldClose=$true}else{$inputTask=[ViewerLifetime]::ReadCommand()}}
  try{$server.Refresh();if($server.HasExited -or $server.StartTime.ToUniversalTime().Ticks -ne $start){$shouldClose=$true}}catch{$shouldClose=$true}
  if($shouldClose -or ([DateTime]::UtcNow-$lastScan).TotalMilliseconds -ge 900){
   $lastScan=[DateTime]::UtcNow
   $items=@(Get-CimInstance Win32_Process -Filter "Name = 'chrome.exe' OR Name = 'msedge.exe' OR Name = 'chrome_crashpad_handler.exe' OR Name = 'crashpad_handler.exe' OR Name = 'powershell.exe' OR Name = 'pwsh.exe'")
   foreach($item in $items){if($item.Name -notmatch '^(powershell|pwsh)\.exe$' -and [ViewerLifetime]::OwnBrowser($item.CommandLine,$ProfileRoot)){$scope.Track([int]$item.ProcessId,$true)}}
   for($pass=0;$pass -lt 6;$pass++){foreach($item in $items){if($item.Name -notmatch '^(powershell|pwsh)\.exe$' -and $scope.HasBrowser([int]$item.ParentProcessId)){$scope.Track([int]$item.ProcessId,$true)}}}
   foreach($item in $items){
    if($item.ProcessId -eq $PID -or $item.Name -notmatch '^(powershell|pwsh)\.exe$'){continue}
    $script=[ViewerLifetime]::Script($item.CommandLine)
    if($script -and $script.StartsWith((Join-Path $Root '.updates')+[IO.Path]::DirectorySeparatorChar,[StringComparison]::OrdinalIgnoreCase)){continue}
    $owned=$item.ParentProcessId -eq $ServerPid
    if($TrackLaunchers -and $script){foreach($name in @('launch.ps1','native-window.ps1','practice-app.ps1','gpt-browser.ps1')){if($script.Equals((Join-Path $Root $name),[StringComparison]::OrdinalIgnoreCase)){$owned=$true}}}
    if($owned){$scope.Track([int]$item.ProcessId,$false)}
   }
  }
  if($shouldClose){break}
  $windows=$scope.Windows();if($windows -gt 0){$seenWindow=$true;$reportedClosed=$false}
  elseif($seenWindow -and -not $reportedClosed){[Console]::WriteLine('{"event":"closed"}');$reportedClosed=$true}
  Start-Sleep -Milliseconds 250
 }
} finally {if($scope){$scope.Dispose()}}
