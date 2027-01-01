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
    "native\gl\platform_win32.c",
    "native\image_decode\gltf_images.c",
    "native\image_decode\decode.c",
    "native\basis_decode\zstddeclib.c"
)
$CppSrc = @(
    "native\meshopt_decode\decode.cpp",
    "native\meshopt_decode\vertexcodec.cpp",
    "native\meshopt_decode\indexcodec.cpp",
    "native\meshopt_decode\vertexfilter.cpp",
    "native\basis_decode\basisu_transcoder.cpp",
    "native\basis_decode\decode.cpp",
    "native\draco_decode\decode.cpp",
    "native\draco_decode\file_utils_stub.cpp"
)
$Draco = Get-ChildItem -Recurse -Filter *.cc "native\draco_decode\draco" | ForEach-Object { $_.FullName }
$OutExe = Join-Path $OutDir "bloodstone-gl.exe"

if (-not $Compiler) {
    if (Get-Command clang-cl -ErrorAction SilentlyContinue) { $Compiler = "clang-cl" }
    elseif (Get-Command cl -ErrorAction SilentlyContinue) { $Compiler = "cl" }
    else { throw "clang-cl or cl not found. Run this from a Visual Studio Build Tools developer command prompt." }
}

$ObjDir = Join-Path $OutDir "winobjs"
if (-not (Test-Path $ObjDir)) { New-Item -ItemType Directory -Path $ObjDir | Out-Null }
$CommonDefines = "/DBASISD_SUPPORT_KTX2_ZSTD=1"
$CommonIncludes = "/I native\gl /I native\basis_decode /I native\draco_decode /I native\meshopt_decode"
$CppFlags = "/std:c++17 /EHsc /D_CRT_SECURE_NO_WARNINGS"

Write-Host "== compile C ($Compiler)"
$Objs = @()
foreach ($f in $Src) {
    $flat = ($f -replace '^.*native\\', '') -replace '\\', '_'
    $o = Join-Path $ObjDir ((Split-Path $flat -Leaf) -replace '\.c$', '.obj')
    if ($Compiler -eq "clang-cl") {
        & clang-cl /nologo /O2 /W3 $CommonDefines $CommonIncludes /c $f /Fo:$o
    } else {
        & cl /nologo /O2 /W3 $CommonDefines $CommonIncludes /c $f /Fo:$o
    }
    if ($LASTEXITCODE -ne 0) { throw "compile failed: $f" }
    $Objs += $o
}

Write-Host "== compile C++ ($Compiler)"
foreach ($f in ($CppSrc + $Draco)) {
    $flat = ($f -replace '^.*native\\', '') -replace '\\', '_'
    $leaf = Split-Path $flat -Leaf
    $o = Join-Path $ObjDir ($leaf -replace '\.cpp$', '.obj' -replace '\.cc$', '.obj')
    if ($Compiler -eq "clang-cl") {
        & clang-cl /nologo /O2 /W3 $CommonDefines $CommonIncludes $CppFlags /c $f /Fo:$o
    } else {
        & cl /nologo /O2 /W3 $CommonDefines $CommonIncludes $CppFlags /c $f /Fo:$o
    }
    if ($LASTEXITCODE -ne 0) { throw "compile failed: $f" }
    $Objs += $o
}

Write-Host "== link"
if ($Compiler -eq "clang-cl") {
    & clang-cl /nologo $Objs /Fe:$OutExe /link opengl32.lib user32.lib gdi32.lib
} else {
    & link /nologo $Objs /OUT:$OutExe opengl32.lib user32.lib gdi32.lib
}
if ($LASTEXITCODE -ne 0) { throw "link failed ($LASTEXITCODE)" }

$Dll = Join-Path $OutDir "bloodstone.dll"
if (-not (Test-Path $Dll)) { throw "missing $Dll" }
if (-not (Test-Path $OutExe)) { throw "missing $OutExe" }
Write-Host "built $OutExe and $Dll"
Write-Host "Shaders are loaded from shaders\glsl (or ..\shaders\glsl for dist\bloodstone-gl.exe)."
