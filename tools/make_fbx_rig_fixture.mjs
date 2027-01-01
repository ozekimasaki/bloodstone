#!/usr/bin/env node
// Generate a deterministic ASCII FBX fixture covering the L2 scope:
// materials (lambert + emissive), a skin deformer with two bone clusters,
// a node hierarchy with raw Lcl TRS, and one anim stack with LINEAR
// translation/rotation and CUBIC scaling channels. Also one referenced
// (non-embedded) texture for the filename passthrough path.
//
// Units/handedness follow the L1 convention: raw FBX numbers, no axis or
// unit conversion (the engine path never rescales).
//
// Usage: node tools/make_fbx_rig_fixture.mjs
// Output: tests/fixtures/fbx/rig.fbx
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "tests", "fixtures", "fbx");
const OUT = path.join(OUT_DIR, "rig.fbx");

const KTIME = 46186158000n; // FBX v7 units per second
// (ufbx resolves mesh->skin_deformers from connections whose DST is the
// Geometry element in v7 files -- Blender does the same -- so the skin is
// connected to both the model node and the geometry.)

// FBX marks the last index of each polygon with its bitwise complement (~i).
const poly = (indices) =>
  indices.map((v, k) => (k === indices.length - 1 ? ~v : v)).join(",");

function geometry(id, name, verts, faces, normals, uvs, uvIndex, matIdx) {
  const pvi = faces.map(poly).join(",");
  const pviCount = faces.reduce((n, f) => n + f.length, 0);
  return `    Geometry: ${id}, "Geometry::${name}", "Mesh" {
        Vertices: *${verts.length * 3} { a: ${verts.flat().join(",")} }
        PolygonVertexIndex: *${pviCount} { a: ${pvi} }
        GeometryVersion: 124
        LayerElementNormal: 0 {
            Version: 101
            Name: ""
            MappingInformationType: "ByVertex"
            ReferenceInformationType: "Direct"
            Normals: *${normals.length * 3} { a: ${normals.flat().join(",")} }
        }
        LayerElementUV: 0 {
            Version: 101
            Name: "UVMap"
            MappingInformationType: "ByPolygonVertex"
            ReferenceInformationType: "IndexToDirect"
            UV: *${uvs.length * 2} { a: ${uvs.flat().join(",")} }
            UVIndex: *${pviCount} { a: ${uvIndex.join(",")} }
        }
        Materials: *${matIdx.length} { a: ${matIdx.join(",")} }
        LayerElementMaterial: 0 {
            Version: 100
            Name: ""
            MappingInformationType: "ByPolygon"
            ReferenceInformationType: "IndexToDirect"
            Materials: *${matIdx.length} { a: ${matIdx.join(",")} }
        }
        Layer: 0 {
            Version: 100
            LayerElement:  {
                Type: "LayerElementMaterial"
                TypedIndex: 0
            }
            LayerElement:  {
                Type: "LayerElementNormal"
                TypedIndex: 0
            }
            LayerElement:  {
                Type: "LayerElementUV"
                TypedIndex: 0
            }
        }
    }`;
}

function meshModel(id, name, trs) {
  const [tx, ty, tz] = trs;
  return `    Model: ${id}, "Model::${name}", "Mesh" {
        Version: 232
        Properties70:  {
            P: "Lcl Translation", "Lcl Translation", "", "A",${tx},${ty},${tz}
            P: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,0
            P: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
        }
    }`;
}

function nodeModel(id, name, trs) {
  const [tx, ty, tz] = trs;
  return `    Model: ${id}, "Model::${name}", "Null" {
        Version: 232
        Properties70:  {
            P: "Lcl Translation", "Lcl Translation", "", "A",${tx},${ty},${tz}
            P: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,0
            P: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
        }
    }`;
}

// Unit-scale LINEAR curve over [0s, 1s] from v0 to v1.
function linearCurve(id, v0, v1) {
  return `    AnimationCurve: ${id}, "AnimCurve::", "" {
        Version: 100
        Default: 0
        KeyVer: 4008
        KeyAttrFlags: 0
        KeyAttrDataFloat: *4 { a: 0,0,0,0 }
        KeyAttrRefCount: *1 { a: 2 }
        KeyTime: *2 { a: 0,${KTIME} }
        KeyValueFloat: *2 { a: ${v0},${v1} }
    }`;
}

// FBX >= 7.200 ASCII stores KeyAttrDataFloat elements as raw uint32 IEEE-754
// bit patterns (ufbx parses that array with the integer format).
function f32bits(v) {
  const buf = Buffer.alloc(4);
  buf.writeFloatLE(v, 0);
  return buf.readUInt32LE(0);
}

// Unit-scale CUBIC curve over [0s, 1s] with user tangents (slopes dv/dt):
// key0 slope-right = s0, key1 slope-left = s1, key1 slope-right = s1.
function cubicCurve(id, v0, v1, s0, s1) {
  // 0x8 CUBIC | 0x400 TANGENT_USER | 0x800 TANGENT_BROKEN = 3080
  return `    AnimationCurve: ${id}, "AnimCurve::", "" {
        Version: 100
        Default: 0
        KeyVer: 4008
        KeyAttrFlags: *2 { a: 3080,3080 }
        KeyAttrDataFloat: *8 { a: ${f32bits(s0)},${f32bits(s1)},0,0, ${f32bits(s1)},0,0,0 }
        KeyAttrRefCount: *2 { a: 1,1 }
        KeyTime: *2 { a: 0,${KTIME} }
        KeyValueFloat: *2 { a: ${v0},${v1} }
    }`;
}

function curveNode(id, label, dx, dy, dz) {
  return `    AnimationCurveNode: ${id}, "AnimCurveNode::${label}", "" {
        Version: 101
        Properties70:  {
            P: "d|X", "number", "Number", "",${dx}
            P: "d|Y", "number", "Number", "",${dy}
            P: "d|Z", "number", "Number", "",${dz}
        }
    }`;
}

// Cube geometry: unit cube 0..1, 6 quad faces, ByVertex normals.
const cubeVerts = [
  [0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0],
  [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1],
];
const cubeFaces = [
  [0, 1, 2, 3], [7, 6, 5, 4], [0, 4, 7, 3], [1, 5, 6, 2], [0, 4, 5, 1], [3, 2, 6, 7],
];
const cubeNormals = [
  [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
  [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
].map((n) => n.map((v) => v / Math.sqrt(3)).map((v) => Number(v.toFixed(6))));
const cubeUV = [[0, 0], [1, 0], [1, 1], [0, 1]];
const cubeUVIndex = Array.from({ length: 24 }, (_, i) => i % 4);

// Skinned quad: bottom pair bound to Bone0, top pair to Bone1.
const skinVerts = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0]];
const skinFaces = [[0, 1, 2], [1, 3, 2]];
const skinNormals = [[0, 0, 1], [0, 0, 1], [0, 0, 1], [0, 0, 1]];
const skinUV = [[0, 0], [1, 0], [0, 1], [1, 1]];
const skinUVIndex = [0, 1, 2, 1, 3, 2];

// Geometry-local material list indices (mesh->materials is ordered by connection fetch).
const cubeMats = [0, 0, 0, 0, 0, 0];
const skinMats = [0, 0];

const identity = "1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1";
// geometry_to_bone for Bone1: mesh-local space translated -1y into bone space.
// FBX stores these 4x4 arrays column-major (data[col*4+row]).
const bone1Xform = "1,0,0,0, 0,1,0,0, 0,0,1,0, 0,-1,0,1";
const bone1Link = "1,0,0,0, 0,1,0,0, 0,0,1,0, 0,1,0,1";

const text = `; FBX 7.4.0 project file -- Bloodstone L2 fixture (deterministic)
FBXHeaderExtension:  {
    FBXHeaderVersion: 1003
    FBXVersion: 7400
    Creator: "Bloodstone make_fbx_rig_fixture"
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
        P: "UnitScaleFactor", "double", "Number", "",1
        P: "TimeMode", "enum", "", "",11
        P: "CustomFrameRate", "double", "Number", "",-1
    }
}
Definitions:  {
    Version: 100
    Count: 18
    ObjectType: "Geometry" {
        Count: 2
    }
    ObjectType: "Model" {
        Count: 4
    }
    ObjectType: "NodeAttribute" {
        Count: 2
    }
    ObjectType: "Texture" {
        Count: 1
    }
    ObjectType: "Material" {
        Count: 2
    }
    ObjectType: "Video" {
        Count: 1
    }
    ObjectType: "Deformer" {
        Count: 3
    }
}
Objects:  {
${geometry(1000, "CubeGeo", cubeVerts, cubeFaces, cubeNormals, cubeUV, cubeUVIndex, cubeMats)}
${geometry(1001, "SkinGeo", skinVerts, skinFaces, skinNormals, skinUV, skinUVIndex, skinMats)}
${meshModel(2000, "AnimCube", [1, 2, 3])}
${meshModel(2001, "SkinMesh", [0, 0, 0])}
${nodeModel(2100, "Bone0", [0, 0, 0])}
${nodeModel(2101, "Bone1", [0, 1, 0])}
    NodeAttribute: 2200, "NodeAttribute::Bone0", "LimbNode" {
        Version: 101
    }
    NodeAttribute: 2201, "NodeAttribute::Bone1", "LimbNode" {
        Version: 101
    }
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
        ShadingModel: "phong"
        MultiLayer: 0
        Properties70:  {
            P: "DiffuseColor", "ColorRGB", "Color", "",0.1,0.1,0.1
            P: "DiffuseFactor", "Number", "", "A",1
            P: "EmissiveColor", "ColorRGB", "Color", "",0,1,0.5
            P: "EmissiveFactor", "Number", "", "A",1
        }
    }
    Texture: 5100, "Texture::T_Ref", "" {
        Type: "TextureFile"
        FileName: "checker.png"
        RelativeFilename: "checker.png"
    }
    Deformer: 3000, "Deformer::Skin_SkinMesh", "Skin" {
        Version: 101
        SkinSubClass: 0
        Properties70:  {
            P: "Link_DeformAcuracy", "double", "Number", "",50
        }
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
    AnimationStack: 6000, "AnimStack::Walk", "" {
        Properties70:  {
            P: "LocalTime", "KTime", "Time", "",0
        }
    }
    AnimationLayer: 6300, "AnimLayer::BaseLayer", "" {
    }
${curveNode(6100, "Lcl Translation", 1, 2, 3)}
${curveNode(6101, "Lcl Scaling", 1, 1, 1)}
${curveNode(6102, "Lcl Rotation", 0, 0, 0)}
${linearCurve(6200, 1, 2)}
${linearCurve(6201, 2, 2)}
${linearCurve(6202, 3, 3)}
${cubicCurve(6203, 1, 2, 1.5, 1.5)}
${cubicCurve(6204, 1, 2, 1.5, 1.5)}
${cubicCurve(6205, 1, 2, 1.5, 1.5)}
${linearCurve(6206, 0, 0)}
${linearCurve(6207, 0, 0)}
${linearCurve(6208, 0, 90)}
}
Connections:  {
    C: "OO",1000,2000
    C: "OO",2000,0
    C: "OO",1001,2001
    C: "OO",2001,0
    C: "OO",2100,0
    C: "OO",2101,2100
    C: "OO",2200,2100
    C: "OO",2201,2101
    C: "OO",5000,2000
    C: "OO",5001,2001
    C: "OP",5100,5000,"DiffuseColor"
    C: "OO",3001,3000
    C: "OO",3002,3000
    C: "OO",2100,3001
    C: "OO",2101,3002
    C: "OO",3000,2001
    C: "OO",3000,1001
    C: "OO",6300,6000
    C: "OO",6100,6300
    C: "OO",6101,6300
    C: "OO",6102,6300
    C: "OP",6200,6100,"d|X"
    C: "OP",6201,6100,"d|Y"
    C: "OP",6202,6100,"d|Z"
    C: "OP",6203,6101,"d|X"
    C: "OP",6204,6101,"d|Y"
    C: "OP",6205,6101,"d|Z"
    C: "OP",6206,6102,"d|X"
    C: "OP",6207,6102,"d|Y"
    C: "OP",6208,6102,"d|Z"
    C: "OP",6100,2000,"Lcl Translation"
    C: "OP",6101,2000,"Lcl Scaling"
    C: "OP",6102,2101,"Lcl Rotation"
}
`;

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, text, "utf8");
console.log(`wrote ${OUT} (${Buffer.byteLength(text)} bytes)`);
