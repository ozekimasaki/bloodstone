#!/usr/bin/env node
// Bloodstone L3: USD fixture builder.
//
// Writes tests/fixtures/usd/:
//   scene.usda      full-feature ASCII scene (our .usda reader target):
//                   animated xformOps (translate timeSamples), static
//                   matrix4d / quatf / rotateXYZ ops, skinned quad mesh,
//                   grid mesh with faceVarying int st + no normals (flat
//                   path), compressed-array shapes, UsdPreviewSurface
//                   materials incl. a .connect UsdUVTexture chain.
//   scene.usdc      scene_ref.usda's content serialized by the minimal crate
//                   WRITER below (v0.8.0 framing: LZ4 + Sdf integer-coded
//                   index arrays + compressed value arrays where the reader
//                   supports them), then round-tripped by our crate reader.
//                   .connect property targets and cross-prim attribute
//                   merging are .usda-only here (documented in usd_decode.js
//                   header), so the crate twin omits them.
//   scene_ref.usda  connect-free twin of scene.usdc (byte-identical IR).
//   cross.usda / cross.usdc / cross.glb / cross.fbx
//                   one shared asset (World > SkelRoot > Skeleton > Bone0 >
//                   Bone1 + skinned quad + animated cube + M_Red/M_Glow)
//                   encoded four ways for the m16 cross-loader test.
//   blender_quad.usdc / blender_quad.usda
//                   REFERENCE files written by the real OpenUSD library
//                   bundled with Blender (`blender --background --python-
//                   expr`), proving our crate reader parses genuine writer
//                   output (LZ4 chunks, compressed vec3/vec2 arrays, dict
//                   metadata, unknown schemas). Regenerated only when
//                   Blender is on PATH; committed artifacts are the source
//                   of truth for `node --test`.
//
// Usage: node tools/make_usd_fixture.mjs

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseUsda, CrateFile, decodeScene, buildGlb,
  intCompressEncode, lz4CompressLiterals,
} from '../web/usd_decode.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OUT_DIR = path.join(ROOT, 'tests', 'fixtures', 'usd');
fs.mkdirSync(OUT_DIR, { recursive: true });

const fmt = (x) => String(x);
const vec3Lit = (a) => '(' + a.map(fmt).join(', ') + ')';
const vec4Lit = (a) => '(' + a.map(fmt).join(', ') + ')';
const vec2Lit = (a) => '(' + a.map(fmt).join(', ') + ')';
const arrLit = (a) => '[' + a.join(', ') + ']';
const vecsLit = (a, f) => '[' + a.map(f).join(', ') + ']';

// ---------------------------------------------------------------------------
// Grid geometry (20 verts / 12 quads) — sized so that faceVertexIndices (36),
// points (20) and st (36) cross the reader's n>=16 value-array compression
// threshold, while faceVertexCounts (9) stays on the raw path.
// ---------------------------------------------------------------------------
const GRID_PTS = [];
for (let j = 0; j < 4; j++) for (let i = 0; i < 5; i++) GRID_PTS.push([i, j, (i + j * 5) * 0.125]);
const GRID_FVC = Array(12).fill(4); /* 4x3 cells */
const GRID_FVI = [];
const GRID_ST = [];
for (let j = 0; j < 3; j++) for (let i = 0; i < 4; i++) {
  const a = j * 5 + i, b = a + 1, c = a + 6, d = a + 5;
  GRID_FVI.push(a, b, c, d);
  // faceVarying must be authored per triangulated corner (fan a,b,c / a,c,d)
  GRID_ST.push([i, j], [i + 1, j], [i + 1, j + 1],
    [i, j], [i + 1, j + 1], [i, j + 1]);
}
const GRID_VIDS = GRID_PTS.map((_, k) => [k, k * 2, k * 3]); // int3[] shape probe

// ---------------------------------------------------------------------------
// Scene texts
// ---------------------------------------------------------------------------

const SCENE_REF_USDA = `#usda 1.0
(
    defaultPrim = "World"
    upAxis = "Y"
    metersPerUnit = 1
)

def Xform "World"
{
    double3 xformOp:translate = (1, 2, 3)
    uniform token[] xformOpOrder = ["xformOp:translate"]

    def Xform "Mover"
    {
        double3 xformOp:translate.timeSamples = {
            0: (0, 0, 0),
            0.5: (2, 4, 6),
            1: (4, 8, 12),
        }
        uniform token[] xformOpOrder = ["xformOp:translate"]
    }

    def Xform "Anchor"
    {
        matrix4d xformOp:transform = (
            (1, 0, 0, 0),
            (0, 1, 0, 0),
            (0, 0, 1, 0),
            (2.5, 0, -1, 1)
        )
        uniform token[] xformOpOrder = ["xformOp:transform"]
    }

    def Xform "Spinner"
    {
        quatf xformOp:orient = (0.9238795325112867, 0, 0, 0.3826834323650898)
        uniform token[] xformOpOrder = ["xformOp:orient"]
    }

    def Xform "RotX"
    {
        float3 xformOp:rotateXYZ = (30, 0, 0)
        uniform token[] xformOpOrder = ["xformOp:rotateXYZ"]
    }

    def Mesh "Quad"
    {
        int[] faceVertexCounts = [3, 3]
        int[] faceVertexIndices = [0, 1, 2, 1, 3, 2]
        uniform token subdivisionScheme = "none"
        normal3f[] normals = ${vecsLit(Array(6).fill([0, 0, 1]), vec3Lit)} (
            interpolation = "faceVarying"
        )
        point3f[] points = ${vecsLit([[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]], vec3Lit)}
        float2[] primvars:st = ${vecsLit([[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]], vec2Lit)} (
            interpolation = "faceVarying"
        )
        int[] skel:jointIndices = ${arrLit(Array(16).fill(0).map((_, k) => k < 8 ? 0 : 1))} (
            interpolation = "vertex"
            elementSize = 4
        )
        float4[] skel:jointWeights = ${vecsLit([[1, 0, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]], vec4Lit)} (
            interpolation = "vertex"
            elementSize = 4
        )
        token skel:rootJoint = "/World/SkelRoot/Skeleton/Root"
        rel material:binding = </World/Materials/M_Red>
    }

    def Mesh "Grid"
    {
        int[] faceVertexCounts = ${arrLit(GRID_FVC)}
        int[] faceVertexIndices = ${arrLit(GRID_FVI)}
        uniform token subdivisionScheme = "none"
        point3f[] points = ${vecsLit(GRID_PTS, vec3Lit)}
        float2[] primvars:st = ${vecsLit(GRID_ST, vec2Lit)} (
            interpolation = "faceVarying"
        )
        int3[] primvars:vids = ${vecsLit(GRID_VIDS, vec3Lit)} (
            interpolation = "vertex"
        )
        rel material:binding = </World/Materials/M_Glow>
    }

    def Scope "Materials"
    {
        def Material "M_Red"
        {
            def Shader "PreviewSurface"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor = (0.8, 0.1, 0.1)
                float inputs:metallic = 0.25
                float inputs:roughness = 0.5
                color3f inputs:emissiveColor = (0.125, 0, 0.5)
                float inputs:opacity = 1
                token outputs:surface
            }
        }
        def Material "M_Glow"
        {
            def Shader "PreviewSurface"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor = (0.2, 0.2, 0.2)
                float inputs:metallic = 0
                float inputs:roughness = 0.4
                color3f inputs:emissiveColor = (0, 1, 0.5)
                float inputs:opacity = 0.5
                token outputs:surface
            }
        }
    }

    def SkelRoot "SkelRoot"
    {
        def Skeleton "Skeleton"
        {
            uniform token[] joints = ["Root", "Root/Bone0", "Root/Bone1"]
            def Xform "Root"
            {
                double3 xformOp:translate = (0, 0, 0)
                uniform token[] xformOpOrder = ["xformOp:translate"]
                def Xform "Bone0"
                {
                    double3 xformOp:translate = (0, 0, 0)
                    uniform token[] xformOpOrder = ["xformOp:translate"]
                }
                def Xform "Bone1"
                {
                    double3 xformOp:translate = (0, 1, 0)
                    uniform token[] xformOpOrder = ["xformOp:translate"]
                }
            }
        }
    }
}
`;

// Full-feature scene: M_Red's PreviewSurface gains a .connect to a
// UsdUVTexture producer (checker.png). .connect is a .usda-only construct in
// our reader pair (attribute merging is single-spec), so scene.usdc carries
// SCENE_REF_USDA instead.
const SCENE_USDA = SCENE_REF_USDA.replace(
  `                color3f inputs:emissiveColor = (0.125, 0, 0.5)
                float inputs:opacity = 1
                token outputs:surface
            }
        }`,
  `                color3f inputs:emissiveColor = (0.125, 0, 0.5)
                float inputs:opacity = 1
                color3f inputs:diffuseColor.connect = </World/Materials/M_Tex/Tex.outputs:rgb>
                token outputs:surface
            }
        }
        def Material "M_Tex"
        {
            def Shader "Tex"
            {
                uniform token info:id = "UsdUVTexture"
                asset inputs:file = @checker.png@
                token outputs:rgb
            }
        }`);

// ---------------------------------------------------------------------------
// Cross-loader asset (shared by m16_cross): one asset encoded four ways
// (glb / fbx / usda / usdc). Node set: World, SkelRoot, Skeleton, Bone0,
// Bone1, SkinMesh, AnimCube. The cube is authored as 12 explicit triangles
// on every path so corner order is identical across loaders (no triangulation
// ambiguity). Materials stay on FBX-Lambert-representable channels only
// (baseColor, emissive, opacity; metallic=0 and roughness=1 are the ufbx
// Lambert defaults, so spec slots compare exactly); the richer metallic/
// roughness/opacity coverage lives in the scene fixtures (USD-only asserts).
// ---------------------------------------------------------------------------

const CUBE = {
  verts: [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
  // quads split into (a,b,c),(a,c,d): fixed 12-triangle order both sides
  tris: [[0, 1, 2], [0, 2, 3], [7, 6, 5], [7, 5, 4], [0, 4, 7], [0, 7, 3],
         [1, 5, 6], [1, 6, 2], [0, 4, 5], [0, 5, 1], [3, 2, 6], [3, 6, 7]],
  normals: [[-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1], [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1]]
    .map((n) => n.map((v) => +(v / Math.sqrt(3)).toFixed(6))),
  uv: [[0, 0], [1, 0], [1, 1], [0, 1]],
};
const CUBE_TRIS_FLAT = CUBE.tris.flat();                       // 36 indices
const CUBE_NORMC = CUBE_TRIS_FLAT.map((vi) => CUBE.normals[vi]); // 36 corner normals
const CUBE_UVC = CUBE_TRIS_FLAT.map((vi) => CUBE.uv[vi % 4]);    // 36 corner uvs

const SKIN_PTS = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]];
const SKIN_IDX = [0, 1, 2, 1, 3, 2];

const CROSS_USDA = `#usda 1.0
(
    defaultPrim = "World"
    upAxis = "Y"
    metersPerUnit = 1
)

def Xform "World"
{
    double3 xformOp:translate = (0, 0, 0)
    uniform token[] xformOpOrder = ["xformOp:translate"]

    def SkelRoot "SkelRoot"
    {
        def Skeleton "Skeleton"
        {
            uniform token[] joints = ["Bone0", "Bone0/Bone1"]
            def Xform "Bone0"
            {
                double3 xformOp:translate = (0, 0, 0)
                uniform token[] xformOpOrder = ["xformOp:translate"]
                def Xform "Bone1"
                {
                    double3 xformOp:translate = (0, 1, 0)
                    uniform token[] xformOpOrder = ["xformOp:translate"]
                }
            }
        }
    }

    def Mesh "SkinMesh"
    {
        int[] faceVertexCounts = [3, 3]
        int[] faceVertexIndices = ${arrLit(SKIN_IDX)}
        uniform token subdivisionScheme = "none"
        normal3f[] normals = ${vecsLit(SKIN_IDX.map(() => [0, 0, 1]), vec3Lit)} (
            interpolation = "faceVarying"
        )
        point3f[] points = ${vecsLit(SKIN_PTS, vec3Lit)}
        float2[] primvars:st = ${vecsLit([[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]], vec2Lit)} (
            interpolation = "faceVarying"
        )
        int[] skel:jointIndices = ${arrLit(Array(16).fill(0).map((_, k) => k < 8 ? 0 : 1))} (
            interpolation = "vertex"
            elementSize = 4
        )
        float4[] skel:jointWeights = ${vecsLit([[1, 0, 0, 0], [1, 0, 0, 0], [0, 1, 0, 0], [0, 1, 0, 0]], vec4Lit)} (
            interpolation = "vertex"
            elementSize = 4
        )
        token skel:rootJoint = "/World/SkelRoot/Skeleton/Bone0"
        rel material:binding = </World/Materials/M_Glow>
    }

    def Mesh "AnimCube"
    {
        double3 xformOp:translate.timeSamples = {
            0: ${vec3Lit([1, 2, 3])},
            1: ${vec3Lit([2, 2, 3])},
        }
        uniform token[] xformOpOrder = ["xformOp:translate"]
        int[] faceVertexCounts = ${arrLit(Array(12).fill(3))}
        int[] faceVertexIndices = ${arrLit(CUBE_TRIS_FLAT)}
        uniform token subdivisionScheme = "none"
        normal3f[] normals = ${vecsLit(CUBE_NORMC, vec3Lit)} (
            interpolation = "faceVarying"
        )
        point3f[] points = ${vecsLit(CUBE.verts, vec3Lit)}
        float2[] primvars:st = ${vecsLit(CUBE_UVC, vec2Lit)} (
            interpolation = "faceVarying"
        )
        rel material:binding = </World/Materials/M_Red>
    }

    def Scope "Materials"
    {
        def Material "M_Red"
        {
            def Shader "PreviewSurface"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor = (0.8, 0.2, 0.1)
                float inputs:metallic = 0
                float inputs:roughness = 1
                color3f inputs:emissiveColor = (0, 0, 0)
                float inputs:opacity = 1
                token outputs:surface
            }
        }
        def Material "M_Glow"
        {
            def Shader "PreviewSurface"
            {
                uniform token info:id = "UsdPreviewSurface"
                color3f inputs:diffuseColor = (0.1, 0.1, 0.1)
                float inputs:metallic = 0
                float inputs:roughness = 1
                color3f inputs:emissiveColor = (0, 1, 0.5)
                float inputs:opacity = 1
                token outputs:surface
            }
        }
    }
}
`;

// ---------------------------------------------------------------------------
// FBX twin of the cross asset (ASCII, ufbx-readable, mirrors
// tools/make_fbx_rig_fixture.mjs conventions).
// ---------------------------------------------------------------------------

const KTIME = 46186158000n; // FBX v7 k-time units per second
const poly = (indices) => indices.map((v, k) => (k === indices.length - 1 ? ~v : v)).join(',');

function fbxGeometry(id, name, verts, faces, normals, uvs, uvIndex, matIdx) {
  const pvi = faces.map(poly).join(',');
  const pviCount = faces.reduce((n, f) => n + f.length, 0);
  return `    Geometry: ${id}, "Geometry::${name}", "Mesh" {
        Vertices: *${verts.length * 3} { a: ${verts.flat().join(',')} }
        PolygonVertexIndex: *${pviCount} { a: ${pvi} }
        GeometryVersion: 124
        LayerElementNormal: 0 {
            Version: 101
            Name: ""
            MappingInformationType: "ByPolygonVertex"
            ReferenceInformationType: "Direct"
            Normals: *${normals.length * 3} { a: ${normals.flat().join(',')} }
        }
        LayerElementUV: 0 {
            Version: 101
            Name: "UVMap"
            MappingInformationType: "ByPolygonVertex"
            ReferenceInformationType: "IndexToDirect"
            UV: *${uvs.length * 2} { a: ${uvs.flat().join(',')} }
            UVIndex: *${pviCount} { a: ${uvIndex.join(',')} }
        }
        LayerElementMaterial: 0 {
            Version: 100
            Name: ""
            MappingInformationType: "ByPolygon"
            ReferenceInformationType: "IndexToDirect"
            Materials: *${matIdx.length} { a: ${matIdx.join(',')} }
        }
        Layer: 0 {
            Version: 100
            LayerElement:  { Type: "LayerElementMaterial" TypedIndex: 0 }
            LayerElement:  { Type: "LayerElementNormal" TypedIndex: 0 }
            LayerElement:  { Type: "LayerElementUV" TypedIndex: 0 }
        }
    }`;
}

function fbxModel(id, name, kind, trs) {
  const [tx, ty, tz] = trs;
  return `    Model: ${id}, "Model::${name}", "${kind}" {
        Version: 232
        Properties70:  {
            P: "Lcl Translation", "Lcl Translation", "", "A",${tx},${ty},${tz}
            P: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,0
            P: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
        }
    }`;
}

const identity = '1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1';
const bone1Xform = '1,0,0,0, 0,1,0,0, 0,0,1,0, 0,-1,0,1';
const bone1Link = '1,0,0,0, 0,1,0,0, 0,0,1,0, 0,1,0,1';

const crossFbxText = () => `; FBX 7.4.0 project file -- Bloodstone L3 cross fixture (deterministic)
FBXHeaderExtension:  {
    FBXHeaderVersion: 1003
    FBXVersion: 7400
    Creator: "Bloodstone make_usd_fixture"
}
GlobalSettings:  {
    Version: 1000
    Properties70:  {
        P: "UpAxis", "int", "Integer", "",1
        P: "UpAxisSign", "int", "Integer", "",1
        P: "FrontAxis", "int", "Integer", "",2
        P: "FrontAxisSign", "int", "Integer", "",1
        P: "CoordAxis", "int", "Integer", "",0
        P: "CoordAxisSign", "int", "Integer", "",1
        P: "UnitScaleFactor", "double", "double", "",1
        P: "TimeMode", "enum", "", "",11
        P: "CustomFrameRate", "double", "double", "",-1
    }
}
Definitions:  {
    Version: 100
    Count: 17
    ObjectType: "Geometry" { Count: 2 }
    ObjectType: "Model" { Count: 7 }
    ObjectType: "NodeAttribute" { Count: 2 }
    ObjectType: "Material" { Count: 2 }
    ObjectType: "Deformer" { Count: 3 }
}
Objects:  {
${fbxGeometry(1000, 'CubeGeo', CUBE.verts, CUBE.tris, CUBE_NORMC, CUBE_UVC, CUBE_TRIS_FLAT.map((_, k) => k), Array(12).fill(0))}
${fbxGeometry(1001, 'SkinGeo', SKIN_PTS, [SKIN_IDX.slice(0, 3), SKIN_IDX.slice(3)], SKIN_IDX.map(() => [0, 0, 1]), [[0, 0], [1, 0], [0, 1], [1, 0], [1, 1], [0, 1]], SKIN_IDX, [0, 0])}
${fbxModel(2000, 'World', 'Null', [0, 0, 0])}
${fbxModel(2001, 'SkelRoot', 'Null', [0, 0, 0])}
${fbxModel(2002, 'Skeleton', 'Null', [0, 0, 0])}
${fbxModel(2003, 'Bone0', 'LimbNode', [0, 0, 0])}
${fbxModel(2004, 'Bone1', 'LimbNode', [0, 1, 0])}
${fbxModel(2005, 'SkinMesh', 'Mesh', [0, 0, 0])}
${fbxModel(2006, 'AnimCube', 'Mesh', [1, 2, 3])}
    NodeAttribute: 2200, "NodeAttribute::Bone0", "LimbNode" { Version: 101 }
    NodeAttribute: 2201, "NodeAttribute::Bone1", "LimbNode" { Version: 101 }
    Material: 5000, "Material::M_Red", "" {
        Version: 102
        ShadingModel: "lambert"
        MultiLayer: 0
        Properties70:  {
            P: "DiffuseColor", "ColorRGB", "Color", "",0.8,0.2,0.1
            P: "DiffuseFactor", "Number", "", "A",1
            P: "TransparencyFactor", "Number", "", "A",0
            P: "Emissive", "Vector3D", "Vector", "",0,0,0
        }
    }
    Material: 5001, "Material::M_Glow", "" {
        Version: 102
        ShadingModel: "lambert"
        MultiLayer: 0
        Properties70:  {
            P: "DiffuseColor", "ColorRGB", "Color", "",0.1,0.1,0.1
            P: "DiffuseFactor", "Number", "", "A",1
            P: "EmissiveColor", "ColorRGB", "Color", "",0,1,0.5
            P: "EmissiveFactor", "Number", "", "A",1
        }
    }
    Deformer: 3000, "Deformer::Skin_SkinMesh", "Skin" {
        Version: 101
        SkinSubClass: 0
        Properties70:  { P: "Link_DeformAcuracy", "double", "Number", "",50 }
    }
    Deformer: 3001, "SubDeformer::Cluster_Bone0", "Cluster" {
        Version: 100
        Indexes: *2 { a: 0,1 }
        Weights: *2 { a: 1,1 }
        Transform: *16 { a: ${identity} }
        TransformLink: *16 { a: ${identity} }
    }
    Deformer: 3002, "SubDeformer::Cluster_Bone1", "Cluster" {
        Version: 100
        Indexes: *2 { a: 2,3 }
        Weights: *2 { a: 1,1 }
        Transform: *16 { a: ${bone1Xform} }
        TransformLink: *16 { a: ${bone1Link} }
    }
    AnimationStack: 6000, "AnimStack::Move", "" {
        Properties70:  { P: "LocalTime", "KTime", "Time", "",0 }
    }
    AnimationLayer: 6300, "AnimLayer::BaseLayer", "" { }
    AnimationCurveNode: 6100, "AnimCurveNode::Lcl Translation", "" {
        Version: 101
        Properties70:  {
            P: "d|X", "number", "Number", "",1
            P: "d|Y", "number", "Number", "",2
            P: "d|Z", "number", "Number", "",3
        }
    }
    AnimationCurve: 6200, "AnimCurve::", "" {
        Version: 100
        Default: 0
        KeyVer: 4008
        KeyAttrFlags: 0
        KeyAttrDataFloat: *4 { a: 0,0,0,0 }
        KeyAttrRefCount: *1 { a: 2 }
        KeyTime: *2 { a: 0,${KTIME} }
        KeyValueFloat: *2 { a: 1,2 }
    }
    AnimationCurve: 6201, "AnimCurve::", "" {
        Version: 100
        Default: 0
        KeyVer: 4008
        KeyAttrFlags: 0
        KeyAttrDataFloat: *4 { a: 0,0,0,0 }
        KeyAttrRefCount: *1 { a: 2 }
        KeyTime: *2 { a: 0,${KTIME} }
        KeyValueFloat: *2 { a: 2,2 }
    }
    AnimationCurve: 6202, "AnimCurve::", "" {
        Version: 100
        Default: 0
        KeyVer: 4008
        KeyAttrFlags: 0
        KeyAttrDataFloat: *4 { a: 0,0,0,0 }
        KeyAttrRefCount: *1 { a: 2 }
        KeyTime: *2 { a: 0,${KTIME} }
        KeyValueFloat: *2 { a: 3,3 }
    }
}
Connections:  {
    C: "OO",1000,2006
    C: "OO",2006,2000
    C: "OO",1001,2005
    C: "OO",2005,2000
    C: "OO",2000,0
    C: "OO",2001,2000
    C: "OO",2002,2001
    C: "OO",2003,2002
    C: "OO",2004,2003
    C: "OO",2200,2003
    C: "OO",2201,2004
    C: "OO",5000,2006
    C: "OO",5001,2005
    C: "OO",3001,3000
    C: "OO",3002,3000
    C: "OO",2003,3001
    C: "OO",2004,3002
    C: "OO",3000,2005
    C: "OO",3000,1001
    C: "OO",6300,6000
    C: "OO",6100,6300
    C: "OP",6200,6100,"d|X"
    C: "OP",6201,6100,"d|Y"
    C: "OP",6202,6100,"d|Z"
    C: "OP",6100,2006,"Lcl Translation"
}
`;

// ---------------------------------------------------------------------------
// Minimal crate writer (v0.8 framing). Mirrors CrateFile in
// web/usd_decode.js one-for-one: magic+version+TOC-pointer header, LZ4 +
// Sdf integer-coded structural arrays, 8-byte rep pairs (lo,hi), DFS path
// rows. Value reps: inline scalars (bool/int/uint/float/half/token/string/
// asset/specifier/variability/double-when-f32-exact + int8-packed small
// compounds), raw blocks (int64/double/compound/matrix), uncompressed
// contiguous arrays, integer-coded compressed arrays (n >= 16) for int
// kinds and both float codes ('i' integer components, 't' component LUT),
// path list-ops, path vectors, and TimeSamples blocks.
// ---------------------------------------------------------------------------

const ARRAY_FLAG = 0x80000000, INLINE_FLAG = 0x40000000, COMPRESS_FLAG = 0x20000000;

// authoring type name -> [crate TYPES name, enum id, element size bytes]
const CRATE_BASE = {
  bool: ['bool', 1, 1], uchar: ['uchar', 2, 1],
  int: ['int', 3, 4], uint: ['uint', 4, 4], int64: ['int64', 5, 8], uint64: ['uint64', 6, 8],
  half: ['half', 7, 2], float: ['float', 8, 4], double: ['double', 9, 8],
  string: ['string', 10, 4], token: ['token', 11, 4], asset: ['asset', 12, 4],
  matrix2d: ['matrix2d', 13, 32], matrix3d: ['matrix3d', 14, 72], matrix4d: ['matrix4d', 15, 128],
  quatd: ['quatd', 16, 32], quatf: ['quatf', 17, 16], quath: ['quath', 18, 8],
  double2: ['double2', 19, 16], float2: ['float2', 20, 8], half2: ['half2', 21, 4], int2: ['int2', 22, 8],
  double3: ['double3', 23, 24], float3: ['float3', 24, 12], half3: ['half3', 25, 6], int3: ['int3', 26, 12],
  double4: ['double4', 27, 32], float4: ['float4', 28, 16], half4: ['half4', 29, 8], int4: ['int4', 30, 16],
  path: ['token', 11, 4], pathExpression: ['token', 11, 4],
  specifier: ['specifier', 42, 4], variability: ['variability', 44, 4],
  timecode: ['double', 9, 8], duration: ['int64', 5, 8],
  color3f: ['float3', 24, 12], color3d: ['double3', 23, 24],
  normal3f: ['float3', 24, 12], normal3d: ['double3', 23, 24],
  point3f: ['float3', 24, 12], point3d: ['double3', 23, 24],
  vector3f: ['float3', 24, 12], vector3d: ['double3', 23, 24],
  texCoord2f: ['float2', 20, 8], texCoord3f: ['float3', 24, 12],
  texCoord2d: ['double2', 19, 16], texCoord3d: ['double3', 23, 24],
};
const COMPOUND_N = {
  matrix2d: 4, matrix3d: 9, matrix4d: 16,
  quatd: 4, quatf: 4, quath: 4,
  double2: 2, float2: 2, half2: 2, int2: 2,
  double3: 3, float3: 3, half3: 3, int3: 3,
  double4: 4, float4: 4, half4: 4, int4: 4,
};
for (const k of Object.keys(CRATE_BASE)) {
  const [base] = CRATE_BASE[k];
  if (COMPOUND_N[base] && !COMPOUND_N[k]) COMPOUND_N[k] = COMPOUND_N[base];
}
// scalar/compound class matching TYPES[kind] in the reader
const SCALAR_KIND = {
  bool: 'b', uchar: 'i', int: 'i', uint: 'i', int64: 'i6', uint64: 'i6',
  half: 'f', float: 'f', double: 'd', timecode: 'd', duration: 'i6',
  string: 's', token: 's', asset: 's', path: 's', pathExpression: 's',
  specifier: 'e', variability: 'e',
};
for (const k of ['matrix2d', 'matrix3d', 'matrix4d', 'double2', 'double3', 'double4', 'quatd', 'color3d', 'normal3d', 'point3d', 'vector3d', 'texCoord2d', 'texCoord3d']) if (CRATE_BASE[k]) SCALAR_KIND[k] = 'd';
for (const k of ['float2', 'float3', 'float4', 'quatf', 'color3f', 'normal3f', 'point3f', 'vector3f', 'texCoord2f', 'texCoord3f']) if (CRATE_BASE[k]) SCALAR_KIND[k] = 'f';
for (const k of ['half2', 'half3', 'half4', 'quath']) if (CRATE_BASE[k]) SCALAR_KIND[k] = 'h';
for (const k of ['int2', 'int3', 'int4']) if (CRATE_BASE[k]) SCALAR_KIND[k] = 'i2';

function f32Bits(v) { const b = new ArrayBuffer(4); new DataView(b).setFloat32(0, v, true); return new DataView(b).getUint32(0, true); }
function f16Bits(v) {
  const b = new ArrayBuffer(4); new DataView(b).setFloat32(0, v, true);
  const f = new DataView(b).getUint32(0, true);
  const sign = (f >>> 16) & 0x8000;
  const e = ((f >>> 23) & 0xff) - 127 + 15;
  const m = f & 0x7fffff;
  if (e <= 0) return sign;
  if (e >= 31) return sign | 0x7c00;
  return sign | (e << 10) | (m >>> 13);
}

function writeScalar(dv, o, kind, v) {
  switch (kind) {
    case 'double': dv.setFloat64(o, v, true); break;
    case 'float': dv.setFloat32(o, v, true); break;
    case 'half': dv.setUint16(o, f16Bits(v), true); break;
    case 'int64': dv.setBigInt64(o, BigInt(Math.trunc(v)), true); break;
    default: dv.setInt32(o, v | 0, true);
  }
}
const SUB_OF = { d: 'double', f: 'float', h: 'half', i2: 'int', i: 'int', i6: 'int64', s: 'str' };

function cat(arrs) {
  const total = arrs.reduce((a, b) => a + (b ? b.length : 0), 0);
  const out = new Uint8Array(total);
  let o = 0;
  for (const a of arrs) { if (a) { out.set(a, o); o += a.length; } }
  return out;
}

class CrateWriter {
  constructor() {
    this.tokens = new Map([['', 0]]);
    this.strings = new Map();
    this.paths = new Map(); // path -> insertion order (parent-first)
    this.specList = [];
    this.blocks = [];
    this._abs = null; // bound in serialize()
    this.registerPath('/');
  }
  tok(t) {
    t = String(t);
    if (!this.tokens.has(t)) this.tokens.set(t, this.tokens.size);
    return this.tokens.get(t);
  }
  str(s) {
    s = String(s);
    if (!this.strings.has(s)) this.strings.set(s, this.tok(s));
    return this.strings.get(s);
  }
  registerPath(p) {
    p = String(p);
    if (this.paths.has(p)) return;
    if (p !== '/') {
      const cut = Math.max(p.lastIndexOf('/'), p.lastIndexOf('.'));
      this.registerPath(cut <= 0 ? '/' : p.slice(0, cut));
    }
    this.paths.set(p, this.paths.size);
  }
  addSpec(spec) {
    this.registerPath(spec.path);
    const fields = [];
    for (const [name, val] of spec.fields) {
      if (val && val.t === 'listop') val.v.explicit.concat(val.v.added).forEach((p) => this.registerPath(p));
      if (val && val.t === 'pathvector') val.v.forEach((p) => this.registerPath(p));
      fields.push([name, val]);
    }
    this.specList.push({ path: spec.path, specType: spec.specType, fields });
  }

  pushBlock(b, type, array, compress) {
    const blockIdx = this.blocks.length;
    this.blocks.push(b);
    return { blockIdx, type, array: !!array, compress: !!compress };
  }

  // value {t, v, arr} -> inline rep {lo, hi} or block ref {blockIdx, ...}
  repFor(val) {
    const baseFull = val.t.endsWith('[]') ? val.t.slice(0, -2) : val.t;
    if (val.t === 'listop' || val.t === 'pathvector') {
      const paths = val.t === 'listop' ? val.v.explicit : val.v;
      const isOp = val.t === 'listop';
      const head = isOp ? 1 : 0;
      const bytes = new Uint8Array(head + 8 + paths.length * 4);
      const dv = new DataView(bytes.buffer);
      if (isOp) dv.setUint8(0, paths.length ? 3 : 0); // op=explicit | hasExplicit
      dv.setBigUint64(head, BigInt(paths.length), true);
      paths.forEach((p, i) => dv.setUint32(head + 8 + i * 4, this._rowId.get(String(p)), true));
      // pathvector/listop are scalar reps (reader cases P / L)
      return this.pushBlock({ size: bytes.length, write: (d, _dv, rel) => d.set(bytes, rel) }, isOp ? 34 : 40, false, false);
    }
    if (val.t === 'timeSamples') return this.tsRep(val.v);
    const cb = CRATE_BASE[baseFull];
    if (!cb) throw new Error(`crate writer: unknown type ${val.t}`);
    const [, type, esz] = cb;
    const kind = SCALAR_KIND[baseFull];

    if (val.arr) {
      const n = val.v.length;
      if (!n) return { lo: 0, hi: ARRAY_FLAG | (type << 16) };
      const per = COMPOUND_N[baseFull] || 1;
      const sub = SUB_OF[kind] || 'int';

      // compressed integer-coded arrays (n >= 16 elements)
      if (n >= 16 && (kind === 'i' || kind === 'i2')) {
        if (kind === 'i6') throw new Error('crate writer: int64[] compression unsupported');
        const flat = new Int32Array(n * per);
        let w = 0;
        for (const el of val.v) {
          const arr = Array.isArray(el) ? el : [el];
          for (let k = 0; k < per; k++) flat[w++] = Math.trunc(Number(arr[k])) | 0;
        }
        const frame = lz4CompressLiterals(intCompressEncode(flat));
        const bytes = cat([this.u64(n), this.u64(frame.length), frame]);
        return this.pushBlock({ size: bytes.length, write: (d, _dv, rel) => d.set(bytes, rel) }, type, true, true);
      }
      // compressed float arrays ('i' integer components, else 't' LUT)
      if (n >= 16 && (kind === 'f' || kind === 'h' || kind === 'd')) {
        if (kind !== 'f') throw new Error(`crate writer: float compression kind ${kind} unsupported`);
        const cnt = n * per;
        const flat = new Float64Array(cnt);
        let q = 0;
        for (const el of val.v) {
          const arr = Array.isArray(el) ? el : [el];
          for (let k = 0; k < per; k++) flat[q++] = Number(arr[k]);
        }
        let allInt = true;
        for (let i = 0; i < cnt; i++) {
          const x = flat[i];
          if (!Number.isInteger(x) || x < -2147483648 || x > 2147483647) { allInt = false; break; }
        }
        if (allInt) {
          const ints = new Int32Array(cnt);
          for (let i = 0; i < cnt; i++) ints[i] = flat[i];
          const frame = lz4CompressLiterals(intCompressEncode(ints));
          const bytes = cat([this.u64(n), Uint8Array.from([0x69]), this.u64(frame.length), frame]);
          return this.pushBlock({ size: bytes.length, write: (d, _dv, rel) => d.set(bytes, rel) }, type, true, true);
        }
        const lut = [];
        const lutIdx = new Map();
        const idx = new Int32Array(cnt);
        for (let i = 0; i < cnt; i++) {
          const key = f32Bits(flat[i]);
          if (!lutIdx.has(key)) { lutIdx.set(key, lut.length); lut.push(Math.fround(flat[i])); }
          idx[i] = lutIdx.get(key);
        }
        const entSize = esz / per;
        const lutBytes = new Uint8Array(lut.length * entSize);
        const ldv = new DataView(lutBytes.buffer);
        lut.forEach((v, i) => writeScalar(ldv, i * entSize, 'float', v));
        const ln = new Uint8Array(4);
        new DataView(ln.buffer).setUint32(0, lut.length, true);
        const frame = lz4CompressLiterals(intCompressEncode(idx));
        const bytes = cat([this.u64(n), Uint8Array.from([0x74]), ln, lutBytes, this.u64(frame.length), frame]);
        return this.pushBlock({ size: bytes.length, write: (d, _dv, rel) => d.set(bytes, rel) }, type, true, true);
      }

      // uncompressed contiguous arrays
      const bytes = new Uint8Array(8 + n * esz);
      const dv = new DataView(bytes.buffer);
      dv.setBigUint64(0, BigInt(n), true);
      let o = 8;
      for (const el of val.v) {
        if (sub === 'str') {
          dv.setUint32(o, baseFull === 'string' ? this.str(el) : this.tok(el), true);
          o += 4;
        } else if (per > 1) {
          const arr = Array.isArray(el) ? el : [el];
          for (let k = 0; k < per; k++) writeScalar(dv, o + k * (esz / per), sub, Number(arr[k]));
          o += esz;
        } else {
          writeScalar(dv, o, sub, kind === 'i6' ? el : Number(el));
          o += esz;
        }
      }
      return this.pushBlock({ size: bytes.length, write: (d, _dv, rel) => d.set(bytes, rel) }, type, true, false);
    }

    switch (kind) {
      case 'b': return { lo: val.v ? 1 : 0, hi: INLINE_FLAG | (type << 16) };
      case 'e': case 'i': return { lo: (Number(val.v) | 0) >>> 0, hi: INLINE_FLAG | (type << 16) };
      case 'i6': {
        const bytes = new Uint8Array(8);
        new DataView(bytes.buffer).setBigInt64(0, BigInt(val.v), true);
        return this.pushBlock({ size: 8, write: (d, _dv, rel) => d.set(bytes, rel) }, type);
      }
      case 'f': {
        if (COMPOUND_N[baseFull]) break;
        return { lo: type === 7 ? f16Bits(val.v) : f32Bits(val.v), hi: INLINE_FLAG | (type << 16) };
      }
      case 'd': {
        if (!COMPOUND_N[baseFull]) {
          const d = Number(val.v);
          if (Object.is(d, Math.fround(d))) return { lo: f32Bits(d), hi: INLINE_FLAG | (type << 16) };
          const bytes = new Uint8Array(8);
          new DataView(bytes.buffer).setFloat64(0, d, true);
          return this.pushBlock({ size: 8, write: (dw, _dv, rel) => dw.set(bytes, rel) }, type);
        }
        break;
      }
      case 's': {
        const idx = val.t === 'string' ? this.str(val.v) : this.tok(val.v);
        return { lo: idx, hi: INLINE_FLAG | (type << 16) };
      }
      default: break;
    }
    // compound scalar
    const n = COMPOUND_N[baseFull];
    const comps = Array.isArray(val.v[0]) ? val.v.flat() : val.v;
    const fits = n >= 2 && n <= 4 && esz <= 32 && comps.every((x) => Number.isInteger(x) && x >= -128 && x <= 127);
    if (fits) {
      let p = 0;
      for (let i = 0; i < n; i++) p = (p | ((Math.trunc(comps[i]) & 0xff) << (8 * i))) >>> 0;
      return { lo: p, hi: INLINE_FLAG | (type << 16) };
    }
    const sub = SUB_OF[kind];
    const bytes = new Uint8Array(esz);
    const bdv = new DataView(bytes.buffer);
    comps.forEach((c, i) => writeScalar(bdv, i * (esz / n), sub, Number(c)));
    return this.pushBlock({ size: esz, write: (d, _dv, rel) => d.set(bytes, rel) }, type);
  }

  tsRep({ times, samples }) {
    const nT = times.length;
    const self = { size: 8 + 8 + nT * 8 + 8 + 8 + 8 + samples.length * 8, _samples: [], write: null };
    const idx = this.blocks.length;
    this.blocks.push(self);
    for (const s of samples) self._samples.push(this.repFor(s));
    self.write = (_d, dv, rel, abs) => {
      const jumpA = 16 + nT * 8;
      dv.setBigInt64(rel, BigInt(jumpA), true);
      dv.setBigUint64(rel + 8, BigInt(nT), true);
      times.forEach((t, i) => dv.setFloat64(rel + 16 + i * 8, t, true));
      const repW = (o, lo, hi) => { dv.setUint32(o, lo >>> 0, true); dv.setUint32(o + 4, hi >>> 0, true); };
      repW(rel + jumpA, abs + 8, (ARRAY_FLAG | (9 << 16)) >>> 0); // double[] times, inline in block
      dv.setBigInt64(rel + jumpA + 8, 8n, true); // jumpB
      const nPos = rel + jumpA + 16;
      dv.setBigUint64(nPos, BigInt(samples.length), true);
      self._samples.forEach((r, k) => {
        const lo = r.lo !== undefined ? r.lo : this._abs(r.blockIdx);
        const hi = r.hi !== undefined ? r.hi
          : ((r.array ? ARRAY_FLAG : 0) | (r.compress ? COMPRESS_FLAG : 0) | (r.type << 16)) >>> 0;
        repW(nPos + 8 + k * 8, lo, hi);
      });
    };
    return { blockIdx: idx, type: 46 };
  }

  u64(n) { const b = new Uint8Array(8); new DataView(b.buffer).setBigUint64(0, BigInt(n), true); return b; }

  buildRows() {
    const children = new Map();
    for (const p of this.paths.keys()) {
      if (p === '/') continue;
      const cut = Math.max(p.lastIndexOf('/'), p.lastIndexOf('.'));
      const parent = cut <= 0 ? '/' : p.slice(0, cut);
      if (!children.has(parent)) children.set(parent, []);
      children.get(parent).push(p);
    }
    const rowId = new Map();
    const pathIdx = [], elemTok = [], jumps = [];
    const subtreeSize = (p) => 1 + (children.get(p) || []).reduce((a, c) => a + subtreeSize(c), 0);
    const go = (list) => {
      list.forEach((p, pos) => {
        const row = rowId.size;
        rowId.set(p, row);
        pathIdx.push(row);
        if (p === '/') elemTok.push(0);
        else {
          const cut = Math.max(p.lastIndexOf('/'), p.lastIndexOf('.'));
          const elem = p.slice(cut + 1);
          elemTok.push(p[cut] === '.' ? -this.tok(elem) : this.tok(elem));
        }
        const kids = children.get(p) || [];
        const hasChild = kids.length > 0;
        const hasSibling = pos + 1 < list.length;
        jumps.push(hasChild && hasSibling ? subtreeSize(p) : hasChild ? -1 : hasSibling ? 0 : -2);
        if (hasChild) go(kids);
      });
    };
    go(['/']);
    return { rowId, pathIdx, elemTok, jumps };
  }

  serialize() {
    const rows = this.buildRows();
    this._rowId = rows.rowId;
    const fields = [];
    const flatFieldSets = [];
    const specFieldSetStart = [];
    for (const s of this.specList) {
      specFieldSetStart.push(flatFieldSets.length);
      for (const [name, val] of s.fields) {
        flatFieldSets.push(fields.length);
        fields.push({ nameTok: this.tok(name), rep: this.repFor(val) });
      }
      flatFieldSets.push(0xFFFFFFFF);
    }
    const dataBase = 88;
    const align = (x) => (x + 7) & ~7;
    let off = dataBase;
    const absOf = [];
    for (const b of this.blocks) { off = align(off); absOf.push(off); off += b.size; }
    this._abs = (i) => absOf[i];
    const dataLen = off - dataBase;
    const data = new Uint8Array(dataLen);
    const ddv = new DataView(data.buffer);
    this.blocks.forEach((b, i) => b.write(data, ddv, absOf[i] - dataBase, absOf[i]));

    const framed = (arr) => {
      const coded = intCompressEncode(Int32Array.from(arr));
      const block = lz4CompressLiterals(coded);
      return cat([this.u64(block.length), block]);
    };
    const tokList = [...this.tokens.keys()];
    const chars = new TextEncoder().encode(tokList.map((t) => t + ' ').join(''));
    for (let i = 0, o = 0; i < tokList.length; i++) { o += tokList[i].length; chars[o] = 0; o += 1; }
    const tokBlock = lz4CompressLiterals(chars);
    const tokensSec = cat([this.u64(tokList.length), this.u64(chars.length), this.u64(tokBlock.length), tokBlock]);
    const strList = [...this.strings.keys()];
    const strSec = cat([this.u64(strList.length), ...strList.map((s) => { const b = new Uint8Array(4); new DataView(b).setUint32(0, this.tok(s), true); return b; })]);
    const repBytes = new Uint8Array(fields.length * 8);
    const rbdv = new DataView(repBytes.buffer);
    fields.forEach((f, i) => {
      const r = f.rep;
      const lo = r.lo !== undefined ? r.lo >>> 0 : absOf[r.blockIdx] >>> 0;
      const hi = r.hi !== undefined ? r.hi >>> 0
        : ((r.array ? ARRAY_FLAG : 0) | (r.compress ? COMPRESS_FLAG : 0) | (r.type << 16)) >>> 0;
      rbdv.setUint32(i * 8, lo, true);
      rbdv.setUint32(i * 8 + 4, hi, true);
    });
    const repBlock = lz4CompressLiterals(repBytes);
    const fieldsSec = cat([this.u64(fields.length), framed(fields.map((f) => f.nameTok)), this.u64(repBlock.length), repBlock]);
    const fieldsetsSec = cat([this.u64(flatFieldSets.length), framed(flatFieldSets)]);
    const pathsSec = cat([this.u64(this.paths.size), this.u64(rows.pathIdx.length),
      framed(rows.pathIdx), framed(rows.elemTok), framed(rows.jumps)]);
    const specsSec = cat([this.u64(this.specList.length),
      framed(this.specList.map((s) => rows.rowId.get(s.path))),
      framed(specFieldSetStart),
      framed(this.specList.map((s) => s.specType))]);

    const sections = [
      ['TOKENS', tokensSec], ['STRINGS', strSec], ['FIELDS', fieldsSec],
      ['FIELDSETS', fieldsetsSec], ['PATHS', pathsSec], ['SPECS', specsSec],
    ];
    let cursor = dataBase + dataLen;
    const layout = sections.map(([name, bytes]) => {
      const s = { name, bytes, start: cursor };
      cursor += bytes.length;
      return s;
    });
    const boot = new Uint8Array(88);
    for (let i = 0; i < 8; i++) boot[i] = 'PXR-USDC'.charCodeAt(i);
    boot[9] = 8; // version 0.8.0 (major byte stays zero)
    new DataView(boot.buffer).setBigUint64(16, BigInt(cursor), true);
    const toc = new Uint8Array(8 + layout.length * 32);
    const tdv = new DataView(toc.buffer);
    tdv.setBigUint64(0, BigInt(layout.length), true);
    layout.forEach((s, i) => {
      const o = 8 + i * 32;
      for (let k = 0; k < s.name.length; k++) toc[o + k] = s.name.charCodeAt(k);
      tdv.setBigInt64(o + 16, BigInt(s.start), true);
      tdv.setBigInt64(o + 24, BigInt(s.bytes.length), true);
    });
    return cat([boot, data, ...layout.map((s) => s.bytes), toc]);
  }
}

function crateFromUsda(text, label) {
  const { specs, warnings } = parseUsda(text);
  if (warnings.length) throw new Error(`${label}: usda parse warnings: ${warnings.join('; ')}`);
  const w = new CrateWriter();
  for (const s of specs) w.addSpec(s);
  return w.serialize();
}

// ---------------------------------------------------------------------------
// Emit + self-verification + real-Blender reference
// ---------------------------------------------------------------------------

const enc = new TextEncoder();

function which(cmd) {
  try {
    const out = execFileSync('/bin/sh', ['-c', `command -v ${cmd}`], { encoding: 'utf8' });
    return out.trim() || null;
  } catch { return null; }
}

function collectNumbers(v, pathStr, out) {
  if (typeof v === 'number' && Number.isFinite(v)) out.push([pathStr, v]);
  else if (typeof v === 'bigint') out.push([pathStr, Number(v)]);
  else if (Array.isArray(v)) v.forEach((x, i) => collectNumbers(x, `${pathStr}[${i}]`, out));
  else if (v && typeof v === 'object') {
    // Maps: buildScene leaves some Maps (materials use plain objects mostly)
    if (v instanceof Map) { for (const [k, x] of v) collectNumbers(x, `${pathStr}{${k}}`, out); return; }
    for (const k of Object.keys(v)) if (k !== 'crate') collectNumbers(v[k], `${pathStr}.${k}`, out);
  }
}

function norm(v) {
  if (typeof v === 'bigint') return Number(v);
  if (v instanceof Map) return [...v.entries()].map(([k, x]) => [k, norm(x)]);
  if (v && typeof v === 'object' && !(v instanceof Uint8Array)) {
    if (Array.isArray(v)) return v.map(norm);
    const o = {};
    for (const k of Object.keys(v)) if (k !== 'crate') o[k] = norm(v[k]);
    return o;
  }
  return v;
}

function shapeOf(v) {
  // structural fingerprint: keys + types, numbers collapsed
  const n = norm(v);
  const walk = (x) => {
    if (typeof x === 'number') return 'N';
    if (Array.isArray(x)) return x.map(walk);
    if (x && typeof x === 'object') {
      const o = {};
      for (const k of Object.keys(x).sort()) o[k] = walk(x[k]);
      return o;
    }
    return x === null ? 'null' : typeof x === 'bigint' ? 'N' : JSON.stringify(x);
  };
  return JSON.stringify(walk(n));
}

function deepCompareNumbers(label, a, b, eps) {
  const sa = shapeOf(a), sb = shapeOf(b);
  if (sa !== sb) {
    let i = 0; while (i < sa.length && i < sb.length && sa[i] === sb[i]) i++;
    throw new Error(`${label}: IR structure differs at ~${i}: usda "${sa.slice(Math.max(0, i - 60), i + 60)}" vs crate "${sb.slice(Math.max(0, i - 60), i + 60)}"`);
  }
  const na = [], nb = [];
  collectNumbers(a, '$', na); collectNumbers(b, '$', nb);
  if (na.length !== nb.length) throw new Error(`${label}: numeric leaf count ${na.length} vs ${nb.length}`);
  let maxDiff = 0, worst = '';
  for (let i = 0; i < na.length; i++) {
    if (na[i][0] !== nb[i][0]) throw new Error(`${label}: leaf path mismatch ${na[i][0]} vs ${nb[i][0]}`);
    const d = Math.abs(na[i][1] - nb[i][1]);
    if (d > maxDiff) { maxDiff = d; worst = na[i][0]; }
    if (d > eps) throw new Error(`${label}: ${na[i][0]} usda=${na[i][1]} crate=${nb[i][1]} diff=${d} > ${eps}`);
  }
  return { leaves: na.length, maxDiff, worst };
}

function verifyCrateSpecs(label, text, crateBytes) {
  const { specs } = parseUsda(text);
  const cf = new CrateFile(crateBytes);
  if (cf.specs.length !== specs.length) throw new Error(`${label}: spec count ${cf.specs.length} != ${specs.length}`);
  for (let i = 0; i < specs.length; i++) {
    const a = specs[i], b = cf.specs[i];
    if (a.path !== b.path) throw new Error(`${label}[${i}] path ${a.path} vs ${b.path}`);
    if (a.specType !== b.specType) throw new Error(`${label}[${i}] specType ${a.specType} vs ${b.specType} at ${a.path}`);
    const ka = [...a.fields.keys()], kb = [...b.fields.keys()];
    if (ka.length !== kb.length) throw new Error(`${label}[${i}] ${a.path} field count ${ka.length} vs ${kb.length}`);
    for (const k of ka) if (!b.fields.has(k)) throw new Error(`${label}[${i}] ${a.path} missing field ${k}`);
  }
  // unpack every rep at least once (exercises every value code path)
  for (const s of cf.specs) for (const [, rep] of s.fields) {
    const v = cf.unpack(rep);
    if (v && v.t && v.t.startsWith('unknown')) throw new Error(`${label}: ${s.path} rep unpacked as ${v.t}`);
  }
  return cf.specs.length;
}

const BLENDER_SCRIPT = (outU, outC) => `
import bpy, os
os.makedirs(${JSON.stringify(path.dirname(outU))}, exist_ok=True)
for ob in list(bpy.data.objects): bpy.data.objects.remove(ob, do_unlink=True)

mesh = bpy.data.meshes.new("Grid")
pts = ${JSON.stringify(GRID_PTS)}
faces = []
for i in range(3):
    for j in range(4):
        a = i + j * 4
        faces.append((a, a + 1, a + 6, a + 5))
mesh.from_pydata(pts, [], faces)
mesh.update()
grid = bpy.data.objects.new("Quad", mesh)
bpy.context.collection.objects.link(grid)

world = bpy.data.objects.new("World", None)
world.location = (1, 2, 3)
bpy.context.collection.objects.link(world)
grid.parent = world

mover_mesh = bpy.data.meshes.new("Cube")
import bmesh
bm = bmesh.new(); bmesh.ops.create_cube(bm, size=1.0); bm.to_mesh(mover_mesh); bm.free()
mover = bpy.data.objects.new("Mover", mover_mesh)
bpy.context.collection.objects.link(mover)
mover.parent = world
mover.location = (0, 0, 0)
mover.keyframe_insert("location", frame=1)
mover.location = (2, 4, 6)
mover.keyframe_insert("location", frame=2)
act = mover.animation_data.action
fcur = list(getattr(act, "fcurves", None) or [])
if not fcur and getattr(act, "slots", None):
    for sl in act.slots:
        fcur = list(getattr(sl, "fcurves", None) or [])
        if fcur: break
for fc in fcur:
    for kp in fc.keyframe_points:
        kp.interpolation = 'LINEAR'

mat = bpy.data.materials.new("M_B")
mat.use_nodes = True
bsdf = mat.node_tree.nodes.get("Principled BSDF")
bsdf.inputs["Base Color"].default_value = (0.8, 0.2, 0.1, 1.0)
bsdf.inputs["Roughness"].default_value = 0.5
grid.data.materials.append(mat)
mover.data.materials.append(mat)

bpy.ops.object.select_all(action='DESELECT')
grid.select_set(True); mover.select_set(True); world.select_set(True)
bpy.context.view_layer.objects.active = world
bpy.ops.wm.usd_export(filepath=${JSON.stringify(outU)}, selected_objects_only=True, convert_orientation=False, export_animation=True, export_global_forward_selection='Y', export_global_up_selection='Z')
bpy.ops.wm.usd_export(filepath=${JSON.stringify(outC)}, selected_objects_only=True, convert_orientation=False, export_animation=True, export_global_forward_selection='Y', export_global_up_selection='Z')
print("BLENDER_EXPORT_OK")
`;

function main() {
  const { mkdirSync, writeFileSync, existsSync, readFileSync } = fs;

  const files = {
    'scene.usda': enc.encode(SCENE_USDA),
    'scene_ref.usda': enc.encode(SCENE_REF_USDA),
    'scene.usdc': crateFromUsda(SCENE_REF_USDA, 'scene_ref'),
    'cross.usda': enc.encode(CROSS_USDA),
    'cross.usdc': crateFromUsda(CROSS_USDA, 'cross'),
    'cross.fbx': enc.encode(crossFbxText()),
  };
  // write raw text/binary fixtures first so debugging artifacts exist even if
  // a later self-check throws
  for (const [name, bytes] of Object.entries(files)) {
    writeFileSync(path.join(OUT_DIR, name), bytes);
  }
  // cross.glb from the crate IR (authoritative twin of the three sources)
  const crossIR = decodeScene(files['cross.usdc']);
  const glb = buildGlb(crossIR);
  if (!(glb[0] === 0x67 && glb[1] === 0x6c && glb[2] === 0x54 && glb[3] === 0x46)) {
    throw new Error('cross.glb: bad magic');
  }
  files['cross.glb'] = glb;
  writeFileSync(path.join(OUT_DIR, 'cross.glb'), glb);

  // -- crate section/rep sanity: spec parity + every rep unpacks --
  let specCount = 0;
  specCount = verifyCrateSpecs('scene.usdc', SCENE_REF_USDA, files['scene.usdc']);
  specCount += verifyCrateSpecs('cross.usdc', CROSS_USDA, files['cross.usdc']);

  // -- IR round-trip usda vs crate --
  const r1 = deepCompareNumbers('scene_ref', decodeScene(enc.encode(SCENE_REF_USDA)), decodeScene(files['scene.usdc']), 1e-6);
  const r2 = deepCompareNumbers('cross', decodeScene(enc.encode(CROSS_USDA)), decodeScene(files['cross.usdc']), 1e-6);

  // -- scene.usda (superset with texture connect) must still build --
  const sceneSup = decodeScene(enc.encode(SCENE_USDA));
  const bound = sceneSup.meshes.length;

  const out = {
    files: Object.fromEntries(Object.entries(files).map(([k, v]) => [k, v.length])),
    specs: specCount, usdaVsCrate: [r1, r2], sceneMeshes: bound,
  };
  console.log(JSON.stringify(out, null, 1));

  // -- real Blender reference --
  const bl = which('blender') || (existsSync('/opt/homebrew/bin/blender') ? '/opt/homebrew/bin/blender' : null);
  const outC = path.join(OUT_DIR, 'blender_quad.usdc');
  const outU = path.join(OUT_DIR, 'blender_quad.usda');
  if (bl) {
    execFileSync(bl, ['--background', '--python-expr', BLENDER_SCRIPT(outU, outC)], { stdio: 'inherit', timeout: 180000 });
  } else if (!existsSync(outC)) {
    console.warn('WARNING: blender unavailable and no committed blender_quad.usdc');
  } else {
    console.log('blender unavailable; keeping committed blender_quad.*');
  }
  for (const f of [outC, outU]) {
    if (!existsSync(f)) continue;
    const bytes = new Uint8Array(readFileSync(f));
    if (f.endsWith('.usdc')) {
      const ir = decodeScene(bytes);
      console.log(`blender_quad.usdc: meshes=${ir.meshes.length} nodes=${ir.nodes.length} anims=${ir.nodes.filter((n) => n.anim).length} mats=${ir.materials.length}`);
    } else {
      const { specs, warnings } = parseUsda(new TextDecoder().decode(bytes));
      console.log(`blender_quad.usda: specs=${specs.length} warnings=${warnings.length}${warnings.length ? ' [' + [...new Set(warnings.map((w) => w.split(' ')[1] || w))].join(',') + ']' : ''}`);
    }
  }
  if (existsSync(outC)) {
    const ir = decodeScene(new Uint8Array(readFileSync(outC)));
    if (!ir.nodes.some((n) => n.anim)) console.warn('NOTE: blender Mover has no anim channels in reader IR');
  }
}
main();
