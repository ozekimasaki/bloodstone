#!/usr/bin/env node
// Generate a minimal, deterministic ASCII FBX fixture for the L1 geometry tests.
// Two meshes: a triangle ("tri") and a quad ("quad"), each with ByPolygonVertex
// normals (Direct) and UVs (IndexToDirect). No materials/animation/skins.
//
// Usage: node tools/make_fbx_fixture.mjs
// Output: tests/fixtures/fbx/tri_quad.fbx
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT_DIR = path.join(ROOT, "tests", "fixtures", "fbx");
const OUT = path.join(OUT_DIR, "tri_quad.fbx");

// FBX marks the last index of each polygon with its bitwise complement (~i).
function poly(indices) {
  return indices.map((v, k) => (k === indices.length - 1 ? ~v : v)).join(",");
}

function geometry(id, name, verts, faces, normals, uvs, uvIndex) {
  const vCount = verts.length * 3;
  const pvi = faces.map(poly).join(",");
  const pviCount = faces.reduce((n, f) => n + f.length, 0);
  const nCount = normals.length * 3;
  const uvCount = uvs.length * 2;
  return `    Geometry: ${id}, "Geometry::${name}", "Mesh" {
        Vertices: *${vCount} { a: ${verts.flat().join(",")} }
        PolygonVertexIndex: *${pviCount} { a: ${pvi} }
        GeometryVersion: 124
        LayerElementNormal: 0 {
            Version: 101
            Name: ""
            MappingInformationType: "ByPolygonVertex"
            ReferenceInformationType: "Direct"
            Normals: *${nCount} { a: ${normals.flat().join(",")} }
        }
        LayerElementUV: 0 {
            Version: 101
            Name: "UVMap"
            MappingInformationType: "ByPolygonVertex"
            ReferenceInformationType: "IndexToDirect"
            UV: *${uvCount} { a: ${uvs.flat().join(",")} }
            UVIndex: *${pviCount} { a: ${uvIndex.join(",")} }
        }
        Layer: 0 {
            Version: 100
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

function model(id, name) {
  return `    Model: ${id}, "Model::${name}", "Mesh" {
        Version: 232
        Properties70:  {
            P: "Lcl Translation", "Lcl Translation", "", "A",0,0,0
            P: "Lcl Rotation", "Lcl Rotation", "", "A",0,0,0
            P: "Lcl Scaling", "Lcl Scaling", "", "A",1,1,1
        }
    }`;
}

const triVerts = [[0, 0, 0], [1, 0, 0], [0, 1, 0]];
const triFaces = [[0, 1, 2]];
const triNormals = [[0, 0, 1], [0, 0, 1], [0, 0, 1]];
const triUV = [[0, 0], [1, 0], [0, 1]];
const triUVIndex = [0, 1, 2];

const quadVerts = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0]];
const quadFaces = [[0, 1, 2, 3]];
const quadNormals = Array.from({ length: 6 }, () => [0, 0, 1]);
const quadUV = [[0, 0], [1, 0], [1, 1], [0, 1]];
const quadUVIndex = [0, 1, 2, 0, 2, 3];

const text = `; FBX 7.4.0 project file -- Bloodstone L1 geometry fixture (deterministic)
FBXHeaderExtension:  {
    FBXHeaderVersion: 1003
    FBXVersion: 7400
    Creator: "Bloodstone make_fbx_fixture"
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
    }
}
Definitions:  {
    Version: 100
    Count: 4
    ObjectType: "Geometry" {
        Count: 2
    }
    ObjectType: "Model" {
        Count: 2
    }
}
Objects:  {
${geometry(1000, "tri", triVerts, triFaces, triNormals, triUV, triUVIndex)}
${model(2000, "tri")}
${geometry(1001, "quad", quadVerts, quadFaces, quadNormals, quadUV, quadUVIndex)}
${model(2001, "quad")}
}
Connections:  {
    C: "OO",1000,2000
    C: "OO",2000,0
    C: "OO",1001,2001
    C: "OO",2001,0
}
`;

fs.mkdirSync(OUT_DIR, { recursive: true });
fs.writeFileSync(OUT, text, "utf8");
console.log(`wrote ${OUT} (${Buffer.byteLength(text)} bytes)`);