[Setup]
AppId={{8D6B2A1E-9C41-4A10-B3D8-90E1C2F407A1}
AppName=CombiBet
AppVersion=1.2.0
AppMutex=Local\CombiBetDesktop-SingleInstance
AppPublisher=BastonCodeBro
AppPublisherURL=https://bastoncodebro.github.io/schedine-demo/
DefaultDirName={localappdata}\CombiBet
DefaultGroupName=CombiBet
PrivilegesRequired=lowest
OutputDir=out
OutputBaseFilename=CombiBet-Windows-Setup
SetupIconFile=combibet.ico
UninstallDisplayIcon={app}\CombiBet.exe
Compression=lzma2
SolidCompression=yes
WizardStyle=modern
ArchitecturesAllowed=x64compatible
ArchitecturesInstallIn64BitMode=x64compatible

[Languages]
Name: "italian"; MessagesFile: "compiler:Languages\Italian.isl"

[Tasks]
Name: "desktopicon"; Description: "{cm:CreateDesktopIcon}"; GroupDescription: "{cm:AdditionalIcons}"

[Files]
Source: "bin\Release\net48\CombiBet.exe"; DestDir: "{app}"; Flags: ignoreversion
Source: "bin\Release\net48\*.dll"; DestDir: "{app}"; Flags: ignoreversion
Source: "bin\Release\net48\runtimes\win-x64\native\WebView2Loader.dll"; DestDir: "{app}"; Flags: ignoreversion

[Icons]
Name: "{group}\CombiBet"; Filename: "{app}\CombiBet.exe"
Name: "{group}\Disinstalla CombiBet"; Filename: "{uninstallexe}"
Name: "{autodesktop}\CombiBet"; Filename: "{app}\CombiBet.exe"; Tasks: desktopicon

[Registry]
Root: HKCU; Subkey: "Software\Classes\combibet"; ValueType: string; ValueName: ""; ValueData: "URL:CombiBet"; Flags: uninsdeletekey
Root: HKCU; Subkey: "Software\Classes\combibet"; ValueType: string; ValueName: "URL Protocol"; ValueData: ""
Root: HKCU; Subkey: "Software\Classes\combibet\DefaultIcon"; ValueType: string; ValueName: ""; ValueData: """{app}\CombiBet.exe"",0"
Root: HKCU; Subkey: "Software\Classes\combibet\shell\open\command"; ValueType: string; ValueName: ""; ValueData: """{app}\CombiBet.exe"" ""%1"""

[UninstallDelete]
Type: filesandordirs; Name: "{localappdata}\CombiBet\WebView2Data"
Type: files; Name: "{localappdata}\CombiBet\update_check.txt"

[Run]
Filename: "{app}\CombiBet.exe"; Description: "{cm:LaunchProgram,CombiBet}"; Flags: nowait postinstall skipifsilent
