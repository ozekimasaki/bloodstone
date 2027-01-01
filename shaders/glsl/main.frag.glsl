precision highp float;
precision highp int;
precision highp sampler2D;
precision highp samplerCube;
precision highp sampler2DArray;

in vec3 v_world_pos;
in vec3 v_normal_world;
in vec2 v_uv;
in vec3 v_tangent_world;
in float v_tangent_sign;
in vec4 v_color;

out vec4 frag_color;

const float PI = 3.141592653589793;
const float ROUGH_MIN = 0.04;
const float F0_DIELECTRIC = 0.04;
const float SPEC_DENOM_EPS = 1e-4;
const float GAMMA = 2.2;
const float ACES_A = 2.51;
const float ACES_B = 0.03;
const float ACES_C = 2.43;
const float ACES_D = 0.59;
const float ACES_E = 0.14;
const float DITHER_SCALE = 52.9829189;
const float DITHER_DOT_X = 0.06711056;
const float DITHER_DOT_Y = 0.00583715;

const int FLAG_ALPHA_MASK = 1;
const int FLAG_ALPHA_BLEND = 2;
const int FLAG_CULL_BACK = 4;
const int FLAG_VERTEX_COLORS = 8;
const int FLAG_MAP_ALBEDO = 16;
const int FLAG_MAP_METAL_ROUGH = 32;
const int FLAG_MAP_NORMAL = 64;
const int FLAG_MAP_OCCLUSION = 128;
const int FLAG_MAP_EMISSIVE = 256;
const int FLAG_UNLIT = 512;

uniform vec3 u_camera_pos;
uniform vec3 u_ambient_sky;
uniform vec3 u_ambient_ground;
uniform float u_ambient_intensity;
uniform int u_probe_active;
uniform vec4 u_probe_sh[9];

uniform int u_shadow_count;
uniform mat4 u_shadow_vp[24];
uniform vec4 u_shadow_texel[4];
uniform vec4 u_shadow_meta[4];
uniform vec4 u_csm_splits;
uniform vec3 u_csm_cam_fwd;
uniform sampler2DArray u_shadow_map0;
uniform sampler2DArray u_shadow_map1;
uniform sampler2DArray u_shadow_map2;
uniform sampler2DArray u_shadow_map3;

uniform int u_dir_count;
uniform vec3 u_dir_direction[4];
uniform vec3 u_dir_color[4];
uniform float u_dir_intensity[4];
uniform int u_dir_shadow[4];

uniform int u_point_count;
uniform vec3 u_point_pos[8];
uniform vec3 u_point_color[8];
uniform float u_point_intensity[8];
uniform float u_point_range[8];
uniform int u_point_shadow[8];

uniform int u_spot_count;
uniform vec3 u_spot_pos[8];
uniform vec3 u_spot_dir[8];
uniform vec3 u_spot_color[8];
uniform float u_spot_intensity[8];
uniform float u_spot_range[8];
uniform float u_spot_inner[8];
uniform float u_spot_outer[8];
uniform int u_spot_shadow[8];

uniform int u_hemi_count;
uniform vec3 u_hemi_sky[2];
uniform vec3 u_hemi_ground[2];
uniform float u_hemi_intensity[2];

uniform int u_view_mode;
uniform int u_linear_out;
uniform int u_mat_kind;
uniform int u_mat_flags;
uniform vec4 u_base_color;
uniform float u_metallic;
uniform float u_roughness;
uniform vec3 u_emissive;
uniform float u_emissive_strength;
uniform vec4 u_params;
uniform float u_time;
uniform float u_alpha_cutoff;
uniform float u_normal_scale;
uniform float u_occlusion_strength;
uniform float u_clearcoat;
uniform float u_clearcoat_roughness;
uniform float u_specular_intensity;
uniform float u_ior;
uniform vec3 u_specular_color;
uniform float u_sheen;
uniform float u_sheen_roughness;
uniform vec3 u_sheen_color;
uniform float u_anisotropy;
uniform float u_anisotropy_rotation;
uniform float u_iridescence;
uniform float u_iridescence_ior;
uniform float u_iridescence_thickness;
uniform float u_transmission;
uniform float u_thickness;
uniform float u_attenuation_distance;
uniform vec3 u_attenuation_color;
uniform float u_dispersion;
uniform vec2 u_resolution;
uniform sampler2D u_scene_color;
uniform vec4 u_uv_transform;
uniform vec4 u_uv_rotation;

uniform int u_env_active;
uniform samplerCube u_env_map;
uniform sampler2D u_brdf_lut;

uniform sampler2D u_albedo_map;
uniform sampler2D u_metal_rough_map;
uniform sampler2D u_normal_map;
uniform sampler2D u_occlusion_map;
uniform sampler2D u_emissive_map;

uniform int u_fog_mode;
uniform vec3 u_fog_color;
uniform float u_fog_density;
uniform float u_fog_near;
uniform float u_fog_far;

float dither_noise(vec2 pixel_coord) {
    return fract(DITHER_SCALE * fract(dot(pixel_coord, vec2(DITHER_DOT_X, DITHER_DOT_Y))));
}

vec3 aces_tonemap(vec3 x) {
    return clamp((x * (ACES_A * x + ACES_B)) / (x * (ACES_C * x + ACES_D) + ACES_E), 0.0, 1.0);
}

vec3 finalize_lit(vec3 linear_color, vec2 pixel_coord) {
    vec3 color = pow(aces_tonemap(linear_color), vec3(1.0 / GAMMA));
    color += vec3((dither_noise(pixel_coord) - 0.5) / 255.0);
    return color;
}

vec3 apply_fog(vec3 color, vec3 world_pos) {
    if (u_fog_mode == 1) {
        float dist = length(world_pos - u_camera_pos);
        float f = clamp((u_fog_far - dist) / max(u_fog_far - u_fog_near, 1e-5), 0.0, 1.0);
        return mix(u_fog_color, color, f);
    }
    if (u_fog_mode == 2) {
        float dist = length(world_pos - u_camera_pos);
        float d = u_fog_density * dist;
        return mix(u_fog_color, color, exp(-(d * d)));
    }
    return color;
}

float sample_shadow(int slot, vec2 uv, float layer) {
    if (slot == 0) { return texture(u_shadow_map0, vec3(uv, layer)).r; }
    if (slot == 1) { return texture(u_shadow_map1, vec3(uv, layer)).r; }
    if (slot == 2) { return texture(u_shadow_map2, vec3(uv, layer)).r; }
    return texture(u_shadow_map3, vec3(uv, layer)).r;
}

vec2 sample_shadow_rg(int slot, vec2 uv, float layer) {
    if (slot == 0) { return texture(u_shadow_map0, vec3(uv, layer)).rg; }
    if (slot == 1) { return texture(u_shadow_map1, vec3(uv, layer)).rg; }
    if (slot == 2) { return texture(u_shadow_map2, vec3(uv, layer)).rg; }
    return texture(u_shadow_map3, vec3(uv, layer)).rg;
}

float shadow_pcf(int slot, int face, vec3 world_pos, vec3 N) {
    mat4 svp = u_shadow_vp[slot * 6 + face];
    vec4 texel = u_shadow_texel[slot];
    vec4 sp = svp * vec4(world_pos + N * texel.z, 1.0);
    vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;
    if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z < 0.0 || uvz.z > 1.0) {
        return 1.0;
    }
    float sum = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
            vec2 sample_uv = uvz.xy + vec2(float(dx), float(dy)) * texel.xy;
            float stored = sample_shadow(slot, sample_uv, float(face));
            sum += (stored + texel.w < uvz.z) ? 0.0 : 1.0;
        }
    }
    return sum / 9.0;
}

float eval_shadow(int slot, vec3 world_pos, vec3 N) {
    if (slot < 0 || slot >= u_shadow_count || slot >= 4) {
        return 1.0;
    }
    int type = int(u_shadow_meta[slot].x);
    if (type == 2) {
        float depth = dot(world_pos - u_camera_pos, u_csm_cam_fwd);
        int c = 3;
        for (int i = 0; i < 4; i++) {
            if (depth < u_csm_splits[i]) { c = i; break; }
        }
        float s = shadow_pcf(slot, c, world_pos, N);
        if (c < 3) {
            float lo = c == 0 ? 0.0 : u_csm_splits[c - 1];
            float hi = u_csm_splits[c];
            float zone = (hi - lo) * 0.1;
            if (zone > 0.0 && depth > hi - zone) {
                float t = clamp((depth - (hi - zone)) / zone, 0.0, 1.0);
                s = mix(s, shadow_pcf(slot, c + 1, world_pos, N), t);
            }
        }
        return s;
    }
    if (type == 3) {
        mat4 svp = u_shadow_vp[slot * 6];
        vec4 texel = u_shadow_texel[slot];
        vec4 sp = svp * vec4(world_pos + N * texel.z, 1.0);
        vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;
        if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z < 0.0 || uvz.z > 1.0) {
            return 1.0;
        }
        vec2 mom = sample_shadow_rg(slot, uvz.xy, 0.0);
        float m1 = mom.x;
        if (uvz.z <= m1) {
            return 1.0;
        }
        float variance = max(mom.y - m1 * m1, 0.0001);
        float d = uvz.z - m1;
        float p = variance / (variance + d * d);
        return clamp((p - 0.3) / 0.7, 0.0, 1.0);
    }
    return shadow_pcf(slot, 0, world_pos, N);
}

float eval_point_shadow(int slot, vec3 world_pos, vec3 N, vec3 light_pos) {
    if (slot < 0 || slot >= u_shadow_count || slot >= 4) {
        return 1.0;
    }
    vec4 texel = u_shadow_texel[slot];
    vec3 d = world_pos - light_pos;
    vec3 ad = abs(d);
    int face;
    if (ad.x >= ad.y && ad.x >= ad.z) {
        face = d.x > 0.0 ? 0 : 1;
    } else if (ad.y >= ad.z) {
        face = d.y > 0.0 ? 2 : 3;
    } else {
        face = d.z > 0.0 ? 4 : 5;
    }
    mat4 svp = u_shadow_vp[slot * 6 + face];
    vec4 sp = svp * vec4(world_pos + N * texel.z, 1.0);
    vec3 uvz = sp.xyz / sp.w * 0.5 + 0.5;
    if (uvz.x < 0.0 || uvz.x > 1.0 || uvz.y < 0.0 || uvz.y > 1.0 || uvz.z < 0.0 || uvz.z > 1.0) {
        return 1.0;
    }
    float sum = 0.0;
    for (int dy = -1; dy <= 1; dy++) {
        for (int dx = -1; dx <= 1; dx++) {
            vec2 sample_uv = uvz.xy + vec2(float(dx), float(dy)) * texel.xy;
            float stored = sample_shadow(slot, sample_uv, float(face));
            sum += (stored + texel.w < uvz.z) ? 0.0 : 1.0;
        }
    }
    return sum / 9.0;
}

vec3 half_vector(vec3 L, vec3 V, vec3 N) {
    vec3 s = L + V;
    float len = length(s);
    if (len > 1e-6) {
        return s / len;
    }
    return N;
}

vec3 eval_iridescence(float eta1, float cosTheta1, float eta2, float thickness, vec3 baseF0) {
    float ratio = eta1 / eta2;
    float sinTheta2Sq = ratio * ratio * (1.0 - cosTheta1 * cosTheta1);
    float cosTheta2Sq = 1.0 - sinTheta2Sq;
    if (cosTheta2Sq < 0.0) {
        return vec3(1.0);
    }
    float cosTheta2 = sqrt(cosTheta2Sq);
    float opd = 2.0 * eta2 * thickness * cosTheta2;
    float rs = (eta1 * cosTheta1 - eta2 * cosTheta2) / (eta1 * cosTheta1 + eta2 * cosTheta2);
    float rp = (eta1 * cosTheta2 - eta2 * cosTheta1) / (eta1 * cosTheta2 + eta2 * cosTheta1);
    float r1 = 0.5 * (rs * rs + rp * rp);
    vec3 r2 = clamp(baseF0, 0.0, 1.0);
    vec3 sr = sqrt(vec3(r1) * r2);
    vec3 phi = 2.0 * PI * opd / vec3(650.0, 550.0, 450.0) + PI;
    vec3 c = cos(phi);
    vec3 num = vec3(r1) + r2 + 2.0 * sr * c;
    vec3 den = vec3(1.0) + vec3(r1) * r2 + 2.0 * sr * c;
    return clamp(num / max(den, vec3(1e-4)), 0.0, 1.0);
}

vec3 eval_brdf(vec3 N, vec3 V, vec3 L, vec3 H, float ndl, vec3 f0, vec3 base_color, float metallic, float rough, float alpha, float aniso, vec3 T, vec3 B, float irid, float irid_ior, float irid_thick) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    float ndh = clamp(dot(N, H), 0.0, 1.0);
    float vdh = clamp(dot(V, H), 0.0, 1.0);
    float alpha2 = alpha * alpha;
    float denom_d = ndh * ndh * (alpha2 - 1.0) + 1.0;
    float d = alpha2 / (PI * denom_d * denom_d);
    float k = (rough + 1.0) * (rough + 1.0) / 8.0;
    float g1_nl = ndl / (ndl * (1.0 - k) + k);
    float g1_nv = ndv / (ndv * (1.0 - k) + k);
    float g = g1_nl * g1_nv;
    vec3 f = f0 + (1.0 - f0) * pow(1.0 - vdh, 5.0);
    if (irid > 0.0) {
        vec3 ir = eval_iridescence(1.0, ndv, irid_ior, irid_thick, f0);
        f = mix(f, ir, irid);
    }
    vec3 spec = d * g * f / (4.0 * ndl * ndv + SPEC_DENOM_EPS);
    if (aniso > 0.0) {
        float aspect = sqrt(1.0 - aniso * 0.9);
        float at = alpha / aspect;
        float ab = alpha * aspect;
        float a2 = at * ab;
        vec3 dv = vec3(ab * dot(T, H), at * dot(B, H), a2 * ndh);
        float w2 = a2 / max(dot(dv, dv), 1e-7);
        float da = a2 * w2 * w2 / PI;
        float gv = ndl * length(vec3(at * dot(T, V), ab * dot(B, V), ndv));
        float glv = ndv * length(vec3(at * dot(T, L), ab * dot(B, L), ndl));
        float va = 0.5 / max(gv + glv, 1e-7);
        spec = vec3(da * va) * f;
    }
    if (u_clearcoat > 0.0) {
        float ccr = clamp(u_clearcoat_roughness, ROUGH_MIN, 1.0);
        float cca = ccr * ccr;
        float cndh = clamp(dot(N, H), 0.0, 1.0);
        float cden = cndh * cndh * (cca - 1.0) + 1.0;
        float cd = cca / (PI * cden * cden);
        float cf = 0.04 + 0.96 * pow(1.0 - ndv, 5.0);
        spec += vec3(cd * cf * u_clearcoat);
    }
    if (u_sheen > 0.0) {
        float sr = clamp(u_sheen_roughness, ROUGH_MIN, 1.0);
        float salpha = sr * sr;
        float sinv = 1.0 / salpha;
        float sin2h = max(1.0 - ndh * ndh, 0.0078125);
        float dcharlie = (2.0 + sinv) * pow(sin2h, sinv * 0.5) / (2.0 * PI);
        float vneubert = clamp(1.0 / (4.0 * (ndl + ndv - ndl * ndv) + SPEC_DENOM_EPS), 0.0, 1.0);
        spec += u_sheen_color * (u_sheen * dcharlie * vneubert);
    }
    vec3 diff = (1.0 - f) * (1.0 - metallic) * base_color / PI;
    return (spec + diff) * ndl;
}

vec3 eval_point_lights(vec3 N, vec3 V, vec3 world_pos, vec3 f0, vec3 base_color, float metallic, float rough, float alpha, float aniso, vec3 T, vec3 B, float irid, float irid_ior, float irid_thick) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 8; i++) {
        if (i >= u_point_count) {
            break;
        }
        vec3 to_light = u_point_pos[i] - world_pos;
        float dist = length(to_light);
        float range = u_point_range[i];
        float atten = 0.0;
        if (dist < range) {
            float ratio = dist / range;
            float ratio2 = ratio * ratio;
            float falloff = 1.0 - ratio2 * ratio2;
            atten = falloff * falloff / (dist * dist + 0.25);
        }
        if (atten <= 0.0) {
            continue;
        }
        vec3 L = to_light / max(dist, 1e-6);
        float ndl = clamp(dot(N, L), 0.0, 1.0);
        if (ndl <= 0.0) {
            continue;
        }
        vec3 H = half_vector(L, V, N);
        float sh = eval_point_shadow(u_point_shadow[i], world_pos, N, u_point_pos[i]);
        vec3 radiance = u_point_color[i] * u_point_intensity[i] * atten * sh;
        sum += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha, aniso, T, B, irid, irid_ior, irid_thick) * radiance;
    }
    return sum;
}

vec3 eval_spot_lights(vec3 N, vec3 V, vec3 world_pos, vec3 f0, vec3 base_color, float metallic, float rough, float alpha, float aniso, vec3 T, vec3 B, float irid, float irid_ior, float irid_thick) {
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 8; i++) {
        if (i >= u_spot_count) {
            break;
        }
        vec3 to_light = u_spot_pos[i] - world_pos;
        float dist = length(to_light);
        float range = u_spot_range[i];
        float atten = 0.0;
        if (dist < range) {
            float ratio = dist / range;
            float ratio2 = ratio * ratio;
            float falloff = 1.0 - ratio2 * ratio2;
            atten = falloff * falloff / (dist * dist + 0.25);
        }
        if (atten <= 0.0) {
            continue;
        }
        vec3 L = to_light / max(dist, 1e-6);
        float c = dot(-L, u_spot_dir[i]);
        float inner = u_spot_inner[i];
        float outer = u_spot_outer[i];
        float t = clamp((c - outer) / max(inner - outer, 1e-5), 0.0, 1.0);
        float cone = t * t * (3.0 - 2.0 * t);
        if (cone <= 0.0) {
            continue;
        }
        float ndl = clamp(dot(N, L), 0.0, 1.0);
        if (ndl <= 0.0) {
            continue;
        }
        vec3 H = half_vector(L, V, N);
        float shadow = eval_shadow(u_spot_shadow[i], world_pos, N);
        vec3 radiance = u_spot_color[i] * u_spot_intensity[i] * atten * cone * shadow;
        sum += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha, aniso, T, B, irid, irid_ior, irid_thick) * radiance;
    }
    return sum;
}

vec3 eval_ambient(vec3 N, vec3 V, vec3 f0, vec3 base_color, float metallic, float rough) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    vec3 hemi = mix(u_ambient_ground, u_ambient_sky, 0.5 + 0.5 * N.y) * u_ambient_intensity;
    vec3 f_amb = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    vec3 ambient_diff = (1.0 - f_amb) * (1.0 - metallic) * base_color * hemi;
    vec3 ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
    return ambient_diff + ambient_spec;
}

// SH9 基底順 [L0, y, z, x, xy, yz, 3z²−1, xz, x²−y²]。項順は shaders.metal と一致させる。
vec3 sh_irradiance(vec3 n) {
    vec3 e = u_probe_sh[0].rgb;
    e += u_probe_sh[1].rgb * n.y;
    e += u_probe_sh[2].rgb * n.z;
    e += u_probe_sh[3].rgb * n.x;
    e += u_probe_sh[4].rgb * (n.x * n.y);
    e += u_probe_sh[5].rgb * (n.y * n.z);
    e += u_probe_sh[6].rgb * (n.z * n.z * 3.0 - 1.0);
    e += u_probe_sh[7].rgb * (n.x * n.z);
    e += u_probe_sh[8].rgb * (n.x * n.x - n.y * n.y);
    return max(vec3(0.0), e);
}

vec3 eval_probe(vec3 N, vec3 V, vec3 f0, vec3 base_color, float metallic, float rough) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    vec3 hemi = sh_irradiance(N);
    vec3 f_amb = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    vec3 ambient_diff = (1.0 - f_amb) * (1.0 - metallic) * base_color * hemi;
    vec3 ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
    return ambient_diff + ambient_spec;
}

vec3 eval_ibl(vec3 N, vec3 V, vec3 f0, vec3 base_color, float metallic, float rough) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    vec3 irr = textureLod(u_env_map, N, 5.0).rgb;
    vec3 R = reflect(-V, N);
    vec3 pref = textureLod(u_env_map, R, rough * 5.0).rgb;
    vec3 kS = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
    vec3 kD = (1.0 - kS) * (1.0 - metallic);
    vec2 brdf = texture(u_brdf_lut, vec2(ndv, rough)).rg;
    vec3 ambient_diff = kD * base_color * irr;
    vec3 ambient_spec = pref * (kS * brdf.x + brdf.y);
    return ambient_diff + ambient_spec;
}

vec3 eval_hemi_lights(vec3 N, vec3 V, vec3 f0, vec3 base_color, float metallic, float rough) {
    float ndv = clamp(dot(N, V), 0.0, 1.0);
    vec3 sum = vec3(0.0);
    for (int i = 0; i < 2; i++) {
        if (i >= u_hemi_count) {
            break;
        }
        vec3 hemi = mix(u_hemi_ground[i], u_hemi_sky[i], 0.5 + 0.5 * N.y) * u_hemi_intensity[i];
        vec3 f_amb = f0 + (max(vec3(1.0 - rough), f0) - f0) * pow(1.0 - ndv, 5.0);
        vec3 ambient_diff = (1.0 - f_amb) * (1.0 - metallic) * base_color * hemi;
        vec3 ambient_spec = f_amb * hemi * (1.0 - rough * 0.7);
        sum += ambient_diff + ambient_spec;
    }
    return sum;
}

void eval_material_kind(int kind, vec3 world_pos, vec3 N, vec3 V, inout vec3 base_color, out vec3 emissive_term) {
    if (kind == 1) {
        float cell = max(u_params.x, 1e-4);
        float line_intensity = u_params.y;
        float major_strength = u_params.z;
        float fade_distance = max(u_params.w, 1e-4);
        vec2 p = world_pos.xz / cell;
        vec2 p4 = p * 0.25;
        vec2 fp = max(fwidth(p), vec2(1e-8));
        vec2 fp4 = max(fwidth(p4), vec2(1e-8));
        vec2 g = abs(fract(p - 0.5) - 0.5) / fp;
        float minor = 1.0 - clamp(min(g.x, g.y), 0.0, 1.0);
        vec2 g4 = abs(fract(p4 - 0.5) - 0.5) / fp4;
        float major = 1.0 - clamp(min(g4.x, g4.y), 0.0, 1.0);
        float fade = clamp(1.0 - length(world_pos.xz - u_camera_pos.xz) / fade_distance, 0.0, 1.0);
        float line = max(minor * 0.45, major * major_strength) * fade * line_intensity;
        base_color = mix(base_color, u_emissive, clamp(line, 0.0, 1.0) * 0.25);
        emissive_term = u_emissive * line;
    } else if (kind == 2) {
        float speed = u_params.x;
        float scale = u_params.y;
        float rim_power = u_params.z;
        float pulse_depth = u_params.w;
        vec3 q = world_pos * scale + vec3(0.0, u_time * speed, 0.0);
        float n1 = 0.5 + 0.5 * sin(q.x * 1.7 + 1.3 * sin(q.z * 2.3 + q.y * 1.1));
        float n2 = 0.5 + 0.5 * sin(q.z * 2.9 - q.y * 1.9 + 1.7 * sin(q.x * 1.3));
        float bands = pow(clamp(n1 * n2 * 1.6, 0.0, 1.0), 1.5);
        float pulse = 1.0 - pulse_depth * (0.5 + 0.5 * sin(u_time * speed * 2.0));
        float rim = pow(clamp(1.0 - max(dot(N, V), 0.0), 0.0, 1.0), rim_power);
        float energy = (0.25 + 0.75 * bands) * pulse;
        vec3 hot = mix(base_color, vec3(1.0), clamp(rim * 0.8 + bands * 0.35, 0.0, 1.0));
        emissive_term = hot * u_emissive_strength * (energy + rim * 1.2);
    } else {
        emissive_term = u_emissive * u_emissive_strength;
    }
}

void main() {
    vec3 N = normalize(v_normal_world);
    if (!gl_FrontFacing) {
        N = -N;
    }
    vec3 world_pos = v_world_pos;
    vec3 V = normalize(u_camera_pos - world_pos);

    if (u_view_mode == 1) {
        frag_color = vec4(pow(u_base_color.rgb, vec3(1.0 / GAMMA)), 1.0);
        return;
    }
    if (u_view_mode == 2) {
        frag_color = vec4(N * 0.5 + 0.5, 1.0);
        return;
    }
    if (u_view_mode == 3) {
        float s0 = 1.0;
        if (u_shadow_count > 0) {
            if (u_shadow_meta[0].x > 0.5) {
                s0 = eval_point_shadow(0, world_pos, N, u_shadow_meta[0].yzw);
            } else {
                s0 = eval_shadow(0, world_pos, N);
            }
        }
        frag_color = vec4(vec3(s0), 1.0);
        return;
    }

    int flags = u_mat_flags;
    bool mask = (flags & FLAG_ALPHA_MASK) != 0;
    bool blend = (flags & FLAG_ALPHA_BLEND) != 0;
    bool is_unlit = (flags & FLAG_UNLIT) != 0 || u_mat_kind == 3;

    vec2 uv_s = v_uv * u_uv_transform.zw;
    vec2 uv = vec2(u_uv_rotation.x * uv_s.x + u_uv_rotation.y * uv_s.y,
                   u_uv_rotation.z * uv_s.x + u_uv_rotation.w * uv_s.y) + u_uv_transform.xy;
    vec3 base_color = u_base_color.rgb;
    float alpha = u_base_color.a;
    if ((flags & FLAG_VERTEX_COLORS) != 0) {
        base_color *= v_color.rgb;
        alpha *= v_color.a;
    }
    if ((flags & FLAG_MAP_ALBEDO) != 0) {
        vec4 alb = texture(u_albedo_map, uv);
        base_color *= alb.rgb;
        alpha *= alb.a;
    }
    alpha = clamp(alpha, 0.0, 1.0);
    if (mask && alpha < u_alpha_cutoff) {
        discard;
    }
    float out_alpha = (blend && !mask) ? alpha : 1.0;

    if (is_unlit) {
        vec3 linear_color = apply_fog(base_color, world_pos);
        frag_color = vec4(u_linear_out != 0 ? linear_color : finalize_lit(linear_color, gl_FragCoord.xy), out_alpha);
        return;
    }

    float metallic = clamp(u_metallic, 0.0, 1.0);
    float rough = clamp(u_roughness, ROUGH_MIN, 1.0);
    if ((flags & FLAG_MAP_METAL_ROUGH) != 0) {
        vec4 mr = texture(u_metal_rough_map, uv);
        metallic = clamp(u_metallic * mr.b, 0.0, 1.0);
        rough = clamp(u_roughness * mr.g, ROUGH_MIN, 1.0);
    }
    float ao = 1.0;
    if ((flags & FLAG_MAP_OCCLUSION) != 0) {
        ao = mix(1.0, texture(u_occlusion_map, uv).r, u_occlusion_strength);
    }
    if ((flags & FLAG_MAP_NORMAL) != 0 && u_mat_kind == 0) {
        vec3 nt = texture(u_normal_map, uv).xyz * 2.0 - 1.0;
        nt.xy *= u_normal_scale;
        vec3 traw = v_tangent_world;
        vec3 T = traw - N * dot(N, traw);
        float tl = length(T);
        if (tl > 1e-6) {
            T = T / tl;
        } else {
            T = normalize(cross(N, abs(N.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        }
        vec3 B = cross(N, T) * v_tangent_sign;
        N = normalize(T * nt.x + B * nt.y + N * nt.z);
    }

    float alpha_ggx = rough * rough;
    vec3 emissive_term = vec3(0.0);
    eval_material_kind(u_mat_kind, world_pos, N, V, base_color, emissive_term);
    if (u_mat_kind == 0 && (flags & FLAG_MAP_EMISSIVE) != 0) {
        emissive_term = u_emissive * u_emissive_strength * texture(u_emissive_map, uv).rgb;
    }
    float f0d = pow((u_ior - 1.0) / (u_ior + 1.0), 2.0) * u_specular_intensity;
    vec3 f0 = mix(vec3(f0d) * u_specular_color, base_color, metallic);

    float aniso = u_anisotropy;
    vec3 Tan = vec3(0.0);
    vec3 Ban = vec3(0.0);
    if (aniso > 0.0) {
        vec3 traw = v_tangent_world;
        vec3 T0 = traw - N * dot(N, traw);
        float tl = length(T0);
        if (tl > 1e-6) {
            T0 = T0 / tl;
        } else {
            T0 = normalize(cross(N, abs(N.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0)));
        }
        vec3 B0 = cross(N, T0) * v_tangent_sign;
        float ca = cos(u_anisotropy_rotation);
        float sa = sin(u_anisotropy_rotation);
        Tan = ca * T0 + sa * B0;
        Ban = -sa * T0 + ca * B0;
    }

    float irid = u_iridescence;
    float irid_ior = u_iridescence_ior;
    float irid_thick = u_iridescence_thickness;

    vec3 direct = vec3(0.0);
    for (int i = 0; i < 4; i++) {
        if (i >= u_dir_count) {
            break;
        }
        vec3 L = u_dir_direction[i];
        float ndl = clamp(dot(N, L), 0.0, 1.0);
        if (ndl > 0.0) {
            vec3 H = half_vector(L, V, N);
            float shadow = eval_shadow(u_dir_shadow[i], world_pos, N);
            vec3 radiance = u_dir_color[i] * u_dir_intensity[i] * shadow;
            direct += eval_brdf(N, V, L, H, ndl, f0, base_color, metallic, rough, alpha_ggx, aniso, Tan, Ban, irid, irid_ior, irid_thick) * radiance;
        }
    }
    direct += eval_point_lights(N, V, world_pos, f0, base_color, metallic, rough, alpha_ggx, aniso, Tan, Ban, irid, irid_ior, irid_thick);
    direct += eval_spot_lights(N, V, world_pos, f0, base_color, metallic, rough, alpha_ggx, aniso, Tan, Ban, irid, irid_ior, irid_thick);
    vec3 ambient;
    if (u_env_active > 0) {
        ambient = eval_ibl(N, V, f0, base_color, metallic, rough);
    } else if (u_probe_active > 0) {
        ambient = eval_probe(N, V, f0, base_color, metallic, rough);
    } else {
        ambient = eval_ambient(N, V, f0, base_color, metallic, rough);
    }
    ambient *= ao;
    ambient += eval_hemi_lights(N, V, f0, base_color, metallic, rough);
    vec3 linear_color = apply_fog(direct + ambient + emissive_term, world_pos);
    if (u_transmission > 0.0) {
        vec3 vright = normalize(cross(vec3(0.0, 1.0, 0.0), V));
        vec3 vup = cross(V, vright);
        vec2 Nv = vec2(dot(N, vright), dot(N, vup));
        vec2 screen_uv = gl_FragCoord.xy / u_resolution;
        vec2 refr = Nv * u_thickness * 0.05;
        float ds = u_dispersion * 0.5;
        vec3 scene;
        scene.r = texture(u_scene_color, clamp(screen_uv + refr * (1.0 + ds), vec2(0.0), vec2(1.0))).r;
        scene.g = texture(u_scene_color, clamp(screen_uv + refr, vec2(0.0), vec2(1.0))).g;
        scene.b = texture(u_scene_color, clamp(screen_uv + refr * (1.0 - ds), vec2(0.0), vec2(1.0))).b;
        vec3 sigma = (vec3(1.0) - u_attenuation_color) / max(u_attenuation_distance, 1e-4);
        vec3 transmitted = scene * exp(-sigma * u_thickness);
        linear_color = mix(linear_color, transmitted, u_transmission);
    }
    frag_color = vec4(u_linear_out != 0 ? linear_color : finalize_lit(linear_color, gl_FragCoord.xy), out_alpha);
}
