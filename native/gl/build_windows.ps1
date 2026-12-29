# ポータブル OpenGL 3.3 ホストの Windows ビルド（Win32/WGL）。
# 必要なもの: Blood 0.0.22、Visual Studio Build Tools（C コンパイラ clang-cl または cl）。
#   powershell -ExecutionPolicy Bypass -File native\gl\build_windows.ps1
param(
    [string]$OutDir = "dist",
    [string]$Blood = "",
    [string]$Compiler = ""
)

$ErrorActionPreference = "Stop"
$Root = Resolve-Path (Join-Path $PSScriptRoot "..\..")
Set-Location $Root
if (-not (Test-Path $OutDir)) { New-Item -ItemType Directory -Path $OutDir | Out-Null }

if (-not $Blood) {
    if ($env:BLOOD) { $Blood = $env:BLOOD }
    elseif (Test-Path (Join-Path $HOME ".blood\bin\blood.exe")) { $Blood = Join-Path $HOME ".blood\bin\blood.exe" }
    else { $Blood = "blood" }
}

Write-Host "== blood build (windows-x64 cdylib)"
& $Blood build bloodstone --release --target windows-x64 --emit cdylib -o (Join-Path $OutDir "bloodstone.dll")
if ($LASTEXITCODE -ne 0) { throw "blood build failed ($LASTEXITCODE)" }

$Src = @(
    "native\gl\glmain.c",
    "native\gl\glrenderer.c",
    "native\gl\glhud.c",
    "native\gl\glfuncs.c",
    "native\gl\glio.c",
    "native\gl\bsapi_dll.c",
    "native\gl\platform_win32.c"
)
$OutExe = Join-Path $OutDir "bloodstone-gl.exe"

if (-not $Compiler) {
    if (Get-Command clang-cl -ErrorAction SilentlyContinue) { $Compiler = "clang-cl" }
    elseif (Get-Command cl -ErrorAction SilentlyContinue) { $Compiler = "cl" }
    else { throw "clang-cl or cl not found. Run this from a Visual Studio Build Tools developer command prompt." }
}

Write-Host "== compile ($Compiler)"
if ($Compiler -eq "clang-cl") {
    & clang-cl /nologo /O2 /W3 /I native\gl @Src /Fe:$OutExe /link opengl32.lib user32.lib gdi32.lib
} else {
    & cl /nologo /O2 /W3 /I native\gl @Src /Fe:$OutExe opengl32.lib user32.lib gdi32.lib
}
if ($LASTEXITCODE -ne 0) { throw "compile failed ($LASTEXITCODE)" }

$Dll = Join-Path $OutDir "bloodstone.dll"
if (-not (Test-Path $Dll)) { throw "missing $Dll" }
if (-not (Test-Path $OutExe)) { throw "missing $OutExe" }
Write-Host "built $OutExe and $Dll"
Write-Host "Shaders are loaded from shaders\glsl (or ..\shaders\glsl for dist\bloodstone-gl.exe)."
