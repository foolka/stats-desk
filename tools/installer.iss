#ifndef AppVersion
  #error AppVersion is required
#endif
[Setup]
AppId={{2BFDB571-4E11-46E3-BCDB-E86DDDB20B06}
AppName=Stats Desk
AppVersion={#AppVersion}
AppPublisher=FermionaPlay
DefaultDirName={localappdata}\Programs\Stats Desk
DisableDirPage=yes
UsePreviousAppDir=no
DefaultGroupName=Stats Desk
PrivilegesRequired=lowest
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible
MinVersion=10.0
DisableProgramGroupPage=yes
WizardStyle=modern
SetupIconFile={#PackageDir}\resources\app.ico
UninstallDisplayIcon={app}\StatsDesk.exe
OutputDir={#OutputDir}
OutputBaseFilename=stats-desk-{#AppVersion}-windows-x64-setup
Compression=lzma2
SolidCompression=yes
CloseApplications=no
RestartApplications=no
[Languages]
Name: "en"; MessagesFile: "compiler:Default.isl"
Name: "ru"; MessagesFile: "compiler:Languages\Russian.isl"
Name: "uk"; MessagesFile: "compiler:Languages\Ukrainian.isl"
[Tasks]
Name: "desktopicon"; Description: "Desktop shortcut / Ярлык на рабочем столе"
[Files]
Source: "{#PackageDir}\*"; DestDir: "{app}"; Flags: ignoreversion recursesubdirs createallsubdirs
[Icons]
Name: "{group}\Stats Desk"; Filename: "{app}\StatsDesk.exe"; WorkingDir: "{app}"; AppUserModelID: "com.fermionaplay.statsdesk"
Name: "{autodesktop}\Stats Desk"; Filename: "{app}\StatsDesk.exe"; WorkingDir: "{app}"; AppUserModelID: "com.fermionaplay.statsdesk"; Tasks: desktopicon
[Run]
Filename: "{app}\StatsDesk.exe"; Description: "Launch Stats Desk"; Flags: postinstall nowait skipifsilent
[Code]
function ProcessGuard(): String;
var Locator, Services, Items: Variant;
begin
  Result := '';
  try
    Locator := CreateOleObject('WbemScripting.SWbemLocator');
    Services := Locator.ConnectServer('.', 'root\CIMV2');
    Items := Services.ExecQuery('SELECT ProcessId FROM Win32_Process WHERE Name = ''StatsDesk.exe''');
    if Items.Count > 0 then Result := 'Close Stats Desk before installing. Your data will be kept.';
  except
    Result := 'Could not check running applications. Installation cancelled.';
  end;
end;
function PrepareToInstall(var NeedsRestart: Boolean): String;
begin
  Result := ProcessGuard();
end;
function InitializeUninstall(): Boolean;
var Reason: String;
begin
  Reason := ProcessGuard(); Result := Reason = '';
  if not Result then MsgBox(Reason, mbInformation, MB_OK);
end;
