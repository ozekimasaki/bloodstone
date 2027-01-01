#include "glrenderer.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#include "bsapi.h"
#include "bsg_frame.h"
#include "glfuncs.h"
#include "glio.h"
#include "glplatform.h"

static const char *const SHADER_FILES[20] = {
    "fullscreen.vert.glsl",
    "sky.frag.glsl",
    "shadow.vert.glsl",
    "shadow.frag.glsl",
    "main.vert.glsl",
    "main.frag.glsl",
    "line.vert.glsl",
    "line.frag.glsl",
    "batch.vert.glsl",
    "shadow_inst.vert.glsl",
    "sprite.vert.glsl",
    "sprite.frag.glsl",
    "point.vert.glsl",
    "point.frag.glsl",
    "line2.vert.glsl",
    "line2.frag.glsl",
    "post.vert.glsl",
    "post.frag.glsl",
    "shadow_vsm.frag.glsl",
    "blur.frag.glsl",
};

enum {
    MAX_MESHES = 32,
    MAX_VERTICES = 32768,
    MAX_INDICES = 131072,
    MAX_TEXTURES = 64,
    ENV_SLOTS = 2,
    ENV_LEVELS = 7,
    BRDF_SIZE = 64,
    TEX_UNIT_COUNT = 14, // 0..13: shadow11/12・scene_copy13 を含む
};

#define TEX_STAGE_BYTES (1024 * 1024 * 4)

static const float SELECTION_COLOR[3] = { 0.30f, 0.90f, 1.00f };
static const float SELECTION_MARGIN = 0.04f;

typedef struct {
    GLint model;
    GLint light_view_proj;
    GLint uv_transform;
    GLint uv_rotation;
    GLint mask_enabled;
    GLint base_alpha;
    GLint mat_cutoff;
    GLint albedo_map;
    GLint skin;
    GLint morph_count;
    GLint morph_weights;
    GLint palette;
    GLint morph_tex;
    GLint face;
} ShadowUniforms;

typedef struct {
    GLint moment_tex;
    GLint layer;
    GLint dir;
    GLint texel;
} BlurUniforms;

typedef struct {
    GLint model;
    GLint normal_matrix;
    GLint view_proj;
    GLint camera_pos;
    GLint ambient_sky;
    GLint ambient_ground;
    GLint ambient_intensity;
    GLint probe_active;
    GLint probe_sh;
    GLint shadow_count;
    GLint shadow_vp;
    GLint shadow_texel;
    GLint shadow_map0;
    GLint shadow_map1;
    GLint shadow_map2;
    GLint shadow_map3;
    GLint shadow_meta;
    GLint csm_splits;
    GLint csm_cam_fwd;
    GLint dir_count;
    GLint dir_direction;
    GLint dir_color;
    GLint dir_intensity;
    GLint dir_shadow;
    GLint point_count;
    GLint point_pos;
    GLint point_color;
    GLint point_intensity;
    GLint point_range;
    GLint point_shadow;
    GLint spot_count;
    GLint spot_pos;
    GLint spot_dir;
    GLint spot_color;
    GLint spot_intensity;
    GLint spot_range;
    GLint spot_inner;
    GLint spot_outer;
    GLint spot_shadow;
    GLint hemi_count;
    GLint hemi_sky;
    GLint hemi_ground;
    GLint hemi_intensity;
    GLint view_mode;
    GLint linear_out;
    GLint mat_kind;
    GLint base_color;
    GLint metallic;
    GLint roughness;
    GLint emissive;
    GLint emissive_strength;
    GLint params;
    GLint time;
    GLint mat_flags;
    GLint alpha_cutoff;
    GLint normal_scale;
    GLint occlusion_strength;
    GLint uv_transform;
    GLint uv_rotation;
    GLint clearcoat;
    GLint clearcoat_roughness;
    GLint specular_intensity;
    GLint ior;
    GLint specular_color;
    GLint sheen;
    GLint sheen_roughness;
    GLint sheen_color;
    GLint anisotropy;
    GLint anisotropy_rotation;
    GLint iridescence;
    GLint iridescence_ior;
    GLint iridescence_thickness;
    GLint scene_color;
    GLint resolution;
    GLint transmission;
    GLint thickness;
    GLint attenuation_distance;
    GLint attenuation_color;
    GLint dispersion;
    GLint env_active;
    GLint env_map;
    GLint brdf_lut;
    GLint albedo_map;
    GLint metal_rough_map;
    GLint normal_map;
    GLint occlusion_map;
    GLint emissive_map;
    GLint fog_mode;
    GLint fog_color;
    GLint fog_density;
    GLint fog_near;
    GLint fog_far;
    GLint skin;
    GLint morph_count;
    GLint morph_weights;
    GLint palette;
    GLint morph_tex;
} MainUniforms;

typedef struct {
    GLint bg_mode;
    GLint linear_out;
    GLint bg_color;
    GLint env_map;
    GLint fog_mode;
    GLint fog_color;
    GLint fog_density;
    GLint fog_far;
    GLint cam_forward;
    GLint cam_fov;
    GLint cam_aspect;
    GLint cam_kind;
} SkyUniforms;

typedef struct {
    GLint view_proj;
    GLint color;
} LineUniforms;

typedef struct {
    GLuint vao;
    GLuint vbo;
    GLuint ibo;
    uint32_t index_count;
    GLuint skin_vao;
    GLuint joints_vbo;
    GLuint weights_vbo;
    int skin;
    int morph_count;
} BsgMesh;

struct BsGlRenderer {
    GLuint prog_sky;
    GLuint prog_shadow;
    GLuint prog_main;
    GLuint prog_line;
    GLuint prog_batch;
    GLuint prog_shadow_batch;
    GLuint prog_shadow_vsm;
    GLuint prog_shadow_vsm_batch;
    GLuint prog_blur;
    GLuint prog_sprite;
    GLuint prog_point;
    GLuint prog_line2;
    GLuint prog_post;
    ShadowUniforms u_shadow;
    ShadowUniforms u_shadow_batch;
    ShadowUniforms u_shadow_vsm;
    ShadowUniforms u_shadow_vsm_batch;
    BlurUniforms u_blur;
    MainUniforms u_batch;
    MainUniforms u_main;
    SkyUniforms u_sky;
    LineUniforms u_line;

    GLuint empty_vao;
    GLuint line_vao;
    GLuint line_vbo;

    GLuint shadow_tex[BSG_FRAME_MAX_SHADOWS];
    GLuint shadow_fbo[BSG_FRAME_MAX_SHADOWS];
    GLuint shadow_tex_b[BSG_FRAME_MAX_SHADOWS];
    GLuint shadow_fbo_b[BSG_FRAME_MAX_SHADOWS];
    int shadow_alloc_type[BSG_FRAME_MAX_SHADOWS];
    int shadow_alloc_size[BSG_FRAME_MAX_SHADOWS];
    int shadow_alloc_layers[BSG_FRAME_MAX_SHADOWS];
    float cam_fwd[3];

    GLuint target_fbo;
    GLuint target_tex;
    GLuint target_rbo;
    int target_w;
    int target_h;

    BsgMesh meshes[MAX_MESHES];
    uint32_t mesh_count;
    uint32_t mesh_revision;
    int meshes_valid;
    uint8_t *vertex_stage;
    uint32_t *index_stage;
    GLuint palette_tex[32];
    int palette_joints[32];
    GLuint morph_tex[MAX_MESHES];
    GLuint dummy_float_tex;
    uint16_t *skin_joints_stage;
    float *skin_weights_stage;
    float *palette_stage;
    float *morph_stage;
    float *morph_row_stage;
    uint32_t palette_anim_rev;
    uint32_t palette_skin_rev;
    uint32_t palette_scene_rev;
    int palette_valid;
    uint32_t morph_tex_revision;
    uint32_t morph_mesh_revision;
    int morph_tex_valid;

    GLuint tex[MAX_TEXTURES];
    uint32_t tex_revision;
    int tex_valid;
    GLuint env_cube[ENV_SLOTS];
    uint32_t env_revision;
    int env_valid;
    GLuint white_tex;
    GLuint dummy_cube;
    GLuint brdf_tex;
    uint8_t *tex_stage;
    GLuint bound_2d[TEX_UNIT_COUNT];
    GLuint bound_cube[TEX_UNIT_COUNT];
    int active_unit;

    int shadow_cache_valid;
    float shadow_cache_h0;
    float shadow_cache_h1;
    float shadow_cache_h2;
    float shadow_cache_h3;
    int shadow_cache_shadow_count;
    unsigned long long shadow_passes;
    unsigned long long shadow_skips;

    GLuint batch_instance_buf;
    GLuint batch_vao[MAX_MESHES];
    int batch_mesh[BSG_MAX_BATCHES];
    int batch_mat[BSG_MAX_BATCHES];
    int batch_count_arr[BSG_MAX_BATCHES];
    int batch_off[BSG_MAX_BATCHES];
    int batch_cast[BSG_MAX_BATCHES];
    int batch_count;
    uint32_t instancer_revision;
    GLuint point_vao;
    GLuint point_vbo;
    GLuint line2_vao;
    GLuint line2_vbo;
    GLuint post_fbo[2];
    GLuint post_tex[2];
    GLuint post_depth[2];
    int post_w;
    int post_h;
    GLuint scene_copy_fbo;
    GLuint scene_copy_tex;
    int scene_copy_w;
    int scene_copy_h;
    GLuint rt_fbo[BSG_MAX_RTS];
    GLuint rt_tex[BSG_MAX_RTS];
    GLuint rt_depth[BSG_MAX_RTS];
    GLuint rt_msaa_color[BSG_MAX_RTS];
    GLuint rt_msaa_depth[BSG_MAX_RTS];
    GLuint rt_resolve_fbo[BSG_MAX_RTS];
    char rt_sig[BSG_MAX_RTS][40];
    int rt_samples[BSG_MAX_RTS];
    int rt_format[BSG_MAX_RTS];
    GLint sp_view_proj, sp_cam_right, sp_cam_up, sp_pos, sp_size, sp_rot, sp_color, sp_has_map, sp_map;
    GLint pt_view_proj, pt_camera_pos, pt_scale;
    GLint po_src, po_depth, po_op, po_mode, po_p0, po_p1, po_texel;
};

static int probe_shader_dir(const char *dir) {
    char path[1400];
    snprintf(path, sizeof(path), "%s/%s", dir, SHADER_FILES[0]);
    FILE *f = fopen(path, "rb");
    if (!f) {
        return 0;
    }
    fclose(f);
    return 1;
}

static int bsg_find_shader_dir(char *out, size_t cap, char *err, size_t err_cap) {
    char exe[1024];
    char cand[4][1200];
    int n = 0;
    const char *env = getenv("BLOODSTONE_SHADERS");
    if (env && env[0] != '\0') {
        snprintf(cand[n], sizeof(cand[n]), "%s", env);
        n++;
    }
    if (bsg_exe_dir(exe, sizeof(exe)) == 0) {
        snprintf(cand[n], sizeof(cand[n]), "%s/../shaders/glsl", exe);
        n++;
    }
    snprintf(cand[n], sizeof(cand[n]), "shaders/glsl");
    n++;
    for (int i = 0; i < n; i++) {
        if (probe_shader_dir(cand[i])) {
            snprintf(out, cap, "%s", cand[i]);
            return 0;
        }
    }
    snprintf(err, err_cap,
             "Shader directory not found (check BLOODSTONE_SHADERS or ../shaders/glsl next to the executable)");
    return -1;
}

// GLSL ES 3.00 のシェーダーを GLSL 3.30 core 用に直す。
// #version 行を 330 core に置き換え、precision 宣言行を取り除く。
static char *adapt_shader(const char *src, int *ok) {
    size_t len = strlen(src);
    size_t cap = len + 64;
    char *out = (char *)malloc(cap);
    if (!out) {
        *ok = 0;
        return NULL;
    }
    size_t at = 0;
    const char *hdr = "#version 330 core\n";
    for (const char *h = hdr; *h; h++) {
        out[at++] = *h;
    }
    const char *p = src;
    if ((unsigned char)p[0] == 0xEF && (unsigned char)p[1] == 0xBB && (unsigned char)p[2] == 0xBF) {
        p += 3;
    }
    while (*p) {
        const char *line_end = strchr(p, '\n');
        size_t line_len = line_end ? (size_t)(line_end - p) : strlen(p);
        const char *s = p;
        size_t s_len = line_len;
        while (s_len > 0 && (*s == ' ' || *s == '\t')) {
            s++;
            s_len--;
        }
        int skip = 0;
        if (s_len >= 8 && strncmp(s, "#version", 8) == 0) {
            skip = 1;
        } else if (s_len >= 9 && strncmp(s, "precision", 9) == 0) {
            skip = 1;
        }
        if (!skip) {
            memcpy(out + at, p, line_len);
            at += line_len;
            if (line_end) {
                out[at++] = '\n';
            }
        }
        if (!line_end) {
            break;
        }
        p = line_end + 1;
    }
    out[at] = 0;
    *ok = 1;
    return out;
}

static GLuint compile_shader(GLenum type, const char *src, const char *label, char *err, size_t err_cap) {
    int adapted_ok = 0;
    char *adapted = adapt_shader(src, &adapted_ok);
    if (!adapted) {
        snprintf(err, err_cap, "Could not allocate memory to convert shader %s", label);
        return 0;
    }
    GLuint sh = glCreateShader(type);
    const GLchar *sources[1] = { adapted };
    glShaderSource(sh, 1, sources, NULL);
    glCompileShader(sh);
    free(adapted);
    GLint status = 0;
    glGetShaderiv(sh, GL_COMPILE_STATUS, &status);
    if (status != GL_TRUE) {
        GLint log_len = 0;
        glGetShaderiv(sh, GL_INFO_LOG_LENGTH, &log_len);
        char *log = (char *)malloc((size_t)(log_len > 0 ? log_len : 1) + 1u);
        GLsizei got = 0;
        if (log) {
            glGetShaderInfoLog(sh, log_len > 0 ? log_len : 1, &got, log);
            log[got > 0 ? got : 0] = 0;
        }
        snprintf(err, err_cap, "Failed to compile shader %s: %s", label, log ? log : "(no log)");
        free(log);
        glDeleteShader(sh);
        return 0;
    }
    return sh;
}

static GLuint link_program(const char *vs_src, const char *fs_src, const char *const *attribs, int attrib_count,
                           const char *label, char *err, size_t err_cap) {
    GLuint vs = compile_shader(GL_VERTEX_SHADER, vs_src, label, err, err_cap);
    if (!vs) {
        return 0;
    }
    char vlabel[128];
    snprintf(vlabel, sizeof(vlabel), "%s fragment", label);
    GLuint fs = compile_shader(GL_FRAGMENT_SHADER, fs_src, vlabel, err, err_cap);
    if (!fs) {
        glDeleteShader(vs);
        return 0;
    }
    GLuint prog = glCreateProgram();
    glAttachShader(prog, vs);
    glAttachShader(prog, fs);
    for (int i = 0; i < attrib_count; i++) {
        glBindAttribLocation(prog, (GLuint)i, attribs[i]);
    }
    glBindFragDataLocation(prog, 0, "frag_color");
    glLinkProgram(prog);
    glDeleteShader(vs);
    glDeleteShader(fs);
    GLint status = 0;
    glGetProgramiv(prog, GL_LINK_STATUS, &status);
    if (status != GL_TRUE) {
        GLint log_len = 0;
        glGetProgramiv(prog, GL_INFO_LOG_LENGTH, &log_len);
        char *log = (char *)malloc((size_t)(log_len > 0 ? log_len : 1) + 1u);
        GLsizei got = 0;
        if (log) {
            glGetProgramInfoLog(prog, log_len > 0 ? log_len : 1, &got, log);
            log[got > 0 ? got : 0] = 0;
        }
        snprintf(err, err_cap, "Failed to link shader %s: %s", label, log ? log : "(no log)");
        free(log);
        glDeleteProgram(prog);
        return 0;
    }
    return prog;
}

static int load_program(const char *dir, const char *vs_file, const char *fs_file,
                        const char *const *attribs, int attrib_count, const char *label, GLuint *out_prog,
                        char *err, size_t err_cap) {
    char path[1400];
    uint8_t *vs_buf = NULL;
    uint8_t *fs_buf = NULL;
    size_t vs_len = 0;
    size_t fs_len = 0;
    snprintf(path, sizeof(path), "%s/%s", dir, vs_file);
    if (bsg_read_file(path, &vs_buf, &vs_len) != 0) {
        snprintf(err, err_cap, "Could not read shader %s: %s", vs_file, path);
        return -1;
    }
    snprintf(path, sizeof(path), "%s/%s", dir, fs_file);
    if (bsg_read_file(path, &fs_buf, &fs_len) != 0) {
        snprintf(err, err_cap, "Could not read shader %s: %s", fs_file, path);
        free(vs_buf);
        return -1;
    }
    GLuint prog = link_program((const char *)vs_buf, (const char *)fs_buf, attribs, attrib_count, label, err, err_cap);
    free(vs_buf);
    free(fs_buf);
    if (!prog) {
        return -1;
    }
    *out_prog = prog;
    return 0;
}

static GLint uloc(GLuint prog, const char *name) {
    return glGetUniformLocation(prog, name);
}

static void collect_main_uniforms(GLuint prog, MainUniforms *m) {
    m->model = uloc(prog, "u_model");
    m->normal_matrix = uloc(prog, "u_normal_matrix");
    m->view_proj = uloc(prog, "u_view_proj");
    m->camera_pos = uloc(prog, "u_camera_pos");
    m->ambient_sky = uloc(prog, "u_ambient_sky");
    m->ambient_ground = uloc(prog, "u_ambient_ground");
    m->ambient_intensity = uloc(prog, "u_ambient_intensity");
    m->probe_active = uloc(prog, "u_probe_active");
    m->probe_sh = uloc(prog, "u_probe_sh");
    m->shadow_count = uloc(prog, "u_shadow_count");
    m->shadow_vp = uloc(prog, "u_shadow_vp");
    m->shadow_texel = uloc(prog, "u_shadow_texel");
    m->shadow_map0 = uloc(prog, "u_shadow_map0");
    m->shadow_map1 = uloc(prog, "u_shadow_map1");
    m->shadow_map2 = uloc(prog, "u_shadow_map2");
    m->shadow_map3 = uloc(prog, "u_shadow_map3");
    m->shadow_meta = uloc(prog, "u_shadow_meta");
    m->csm_splits = uloc(prog, "u_csm_splits");
    m->csm_cam_fwd = uloc(prog, "u_csm_cam_fwd");
    m->dir_count = uloc(prog, "u_dir_count");
    m->dir_direction = uloc(prog, "u_dir_direction");
    m->dir_color = uloc(prog, "u_dir_color");
    m->dir_intensity = uloc(prog, "u_dir_intensity");
    m->dir_shadow = uloc(prog, "u_dir_shadow");
    m->point_count = uloc(prog, "u_point_count");
    m->point_pos = uloc(prog, "u_point_pos");
    m->point_color = uloc(prog, "u_point_color");
    m->point_intensity = uloc(prog, "u_point_intensity");
    m->point_range = uloc(prog, "u_point_range");
    m->point_shadow = uloc(prog, "u_point_shadow");
    m->spot_count = uloc(prog, "u_spot_count");
    m->spot_pos = uloc(prog, "u_spot_pos");
    m->spot_dir = uloc(prog, "u_spot_dir");
    m->spot_color = uloc(prog, "u_spot_color");
    m->spot_intensity = uloc(prog, "u_spot_intensity");
    m->spot_range = uloc(prog, "u_spot_range");
    m->spot_inner = uloc(prog, "u_spot_inner");
    m->spot_outer = uloc(prog, "u_spot_outer");
    m->spot_shadow = uloc(prog, "u_spot_shadow");
    m->hemi_count = uloc(prog, "u_hemi_count");
    m->hemi_sky = uloc(prog, "u_hemi_sky");
    m->hemi_ground = uloc(prog, "u_hemi_ground");
    m->hemi_intensity = uloc(prog, "u_hemi_intensity");
    m->view_mode = uloc(prog, "u_view_mode");
    m->linear_out = uloc(prog, "u_linear_out");
    m->mat_kind = uloc(prog, "u_mat_kind");
    m->base_color = uloc(prog, "u_base_color");
    m->metallic = uloc(prog, "u_metallic");
    m->roughness = uloc(prog, "u_roughness");
    m->emissive = uloc(prog, "u_emissive");
    m->emissive_strength = uloc(prog, "u_emissive_strength");
    m->params = uloc(prog, "u_params");
    m->time = uloc(prog, "u_time");
    m->mat_flags = uloc(prog, "u_mat_flags");
    m->alpha_cutoff = uloc(prog, "u_alpha_cutoff");
    m->normal_scale = uloc(prog, "u_normal_scale");
    m->occlusion_strength = uloc(prog, "u_occlusion_strength");
    m->uv_transform = uloc(prog, "u_uv_transform");
    m->uv_rotation = uloc(prog, "u_uv_rotation");
    m->clearcoat = uloc(prog, "u_clearcoat");
    m->clearcoat_roughness = uloc(prog, "u_clearcoat_roughness");
    m->specular_intensity = uloc(prog, "u_specular_intensity");
    m->ior = uloc(prog, "u_ior");
    m->specular_color = uloc(prog, "u_specular_color");
    m->sheen = uloc(prog, "u_sheen");
    m->sheen_roughness = uloc(prog, "u_sheen_roughness");
    m->sheen_color = uloc(prog, "u_sheen_color");
    m->anisotropy = uloc(prog, "u_anisotropy");
    m->anisotropy_rotation = uloc(prog, "u_anisotropy_rotation");
    m->iridescence = uloc(prog, "u_iridescence");
    m->iridescence_ior = uloc(prog, "u_iridescence_ior");
    m->iridescence_thickness = uloc(prog, "u_iridescence_thickness");
    m->scene_color = uloc(prog, "u_scene_color");
    m->resolution = uloc(prog, "u_resolution");
    m->transmission = uloc(prog, "u_transmission");
    m->thickness = uloc(prog, "u_thickness");
    m->attenuation_distance = uloc(prog, "u_attenuation_distance");
    m->attenuation_color = uloc(prog, "u_attenuation_color");
    m->dispersion = uloc(prog, "u_dispersion");
    m->env_active = uloc(prog, "u_env_active");
    m->env_map = uloc(prog, "u_env_map");
    m->brdf_lut = uloc(prog, "u_brdf_lut");
    m->albedo_map = uloc(prog, "u_albedo_map");
    m->metal_rough_map = uloc(prog, "u_metal_rough_map");
    m->normal_map = uloc(prog, "u_normal_map");
    m->occlusion_map = uloc(prog, "u_occlusion_map");
    m->emissive_map = uloc(prog, "u_emissive_map");
    m->fog_mode = uloc(prog, "u_fog_mode");
    m->fog_color = uloc(prog, "u_fog_color");
    m->fog_density = uloc(prog, "u_fog_density");
    m->fog_near = uloc(prog, "u_fog_near");
    m->fog_far = uloc(prog, "u_fog_far");
    m->skin = uloc(prog, "u_skin");
    m->morph_count = uloc(prog, "u_morph_count");
    m->morph_weights = uloc(prog, "u_morph_weights");
    m->palette = uloc(prog, "u_palette");
    m->morph_tex = uloc(prog, "u_morph_tex");
}

static GLuint bsg_shadow_tex(int size, int layers, GLenum internal, GLenum format, GLenum type, GLint filter) {
    GLuint t;
    glGenTextures(1, &t);
    glBindTexture(GL_TEXTURE_2D_ARRAY, t);
    glTexImage3D(GL_TEXTURE_2D_ARRAY, 0, internal, size, size, layers, 0, format, type, NULL);
    glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MIN_FILTER, filter);
    glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MAG_FILTER, filter);
    glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    return t;
}

static void bsg_ensure_shadow_slot(BsGlRenderer *r, int s, int type) {
    int size = type == 1 ? BSG_POINT_SHADOW_SIZE : BSG_SHADOW_SIZE;
    int layers = type == 1 ? BSG_SHADOW_FACES : (type == 2 ? BSG_CSM_FACES : 1);
    if (r->shadow_tex[s] && r->shadow_alloc_size[s] == size && r->shadow_alloc_layers[s] == layers && r->shadow_alloc_type[s] == type) {
        return;
    }
    if (r->shadow_tex[s]) {
        glDeleteTextures(1, &r->shadow_tex[s]);
        glDeleteFramebuffers(1, &r->shadow_fbo[s]);
    }
    if (r->shadow_tex_b[s]) {
        glDeleteTextures(1, &r->shadow_tex_b[s]);
        glDeleteFramebuffers(1, &r->shadow_fbo_b[s]);
        r->shadow_tex_b[s] = 0;
        r->shadow_fbo_b[s] = 0;
    }
    const GLenum color_attachments[1] = { GL_COLOR_ATTACHMENT0 };
    if (type == 3) {
        r->shadow_tex[s] = bsg_shadow_tex(size, layers, GL_RG16F, GL_RG, GL_HALF_FLOAT, GL_LINEAR);
        r->shadow_tex_b[s] = bsg_shadow_tex(size, layers, GL_RG16F, GL_RG, GL_HALF_FLOAT, GL_LINEAR);
        glGenFramebuffers(1, &r->shadow_fbo[s]);
        glBindFramebuffer(GL_FRAMEBUFFER, r->shadow_fbo[s]);
        glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, r->shadow_tex[s], 0, 0);
        glDrawBuffers(1, color_attachments);
        glGenFramebuffers(1, &r->shadow_fbo_b[s]);
        glBindFramebuffer(GL_FRAMEBUFFER, r->shadow_fbo_b[s]);
        glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, r->shadow_tex_b[s], 0, 0);
        glDrawBuffers(1, color_attachments);
    } else {
        r->shadow_tex[s] = bsg_shadow_tex(size, layers, GL_DEPTH_COMPONENT24, GL_DEPTH_COMPONENT, GL_UNSIGNED_INT, GL_NEAREST);
        glBindTexture(GL_TEXTURE_2D_ARRAY, r->shadow_tex[s]);
        glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_COMPARE_MODE, GL_NONE);
        glGenFramebuffers(1, &r->shadow_fbo[s]);
        glBindFramebuffer(GL_FRAMEBUFFER, r->shadow_fbo[s]);
        glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, r->shadow_tex[s], 0, 0);
        const GLenum none_attachments[1] = { GL_NONE };
        glDrawBuffers(1, none_attachments);
        glReadBuffer(GL_NONE);
    }
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    r->shadow_alloc_size[s] = size;
    r->shadow_alloc_layers[s] = layers;
    r->shadow_alloc_type[s] = type;
    r->shadow_cache_valid = 0;
}

static void bsg_collect_shadow(GLuint prog, ShadowUniforms *u) {
    u->model = uloc(prog, "u_model");
    u->light_view_proj = uloc(prog, "u_light_view_proj");
    u->uv_transform = uloc(prog, "u_uv_transform");
    u->uv_rotation = uloc(prog, "u_uv_rotation");
    u->mask_enabled = uloc(prog, "u_mask_enabled");
    u->base_alpha = uloc(prog, "u_base_alpha");
    u->mat_cutoff = uloc(prog, "u_mat_cutoff");
    u->albedo_map = uloc(prog, "u_albedo_map");
    u->skin = uloc(prog, "u_skin");
    u->morph_count = uloc(prog, "u_morph_count");
    u->morph_weights = uloc(prog, "u_morph_weights");
    u->palette = uloc(prog, "u_palette");
    u->morph_tex = uloc(prog, "u_morph_tex");
    u->face = uloc(prog, "u_face");
}

int bsg_renderer_create(BsGlRenderer **out, int *err_code, char *err, size_t err_cap) {
    BsGlRenderer *r = (BsGlRenderer *)calloc(1, sizeof(BsGlRenderer));
    if (!r) {
        *err_code = BSG_ERR_GL;
        snprintf(err, err_cap, "Could not allocate memory for the renderer");
        return -1;
    }
    r->vertex_stage = (uint8_t *)malloc((size_t)MAX_VERTICES * 64u);
    r->index_stage = (uint32_t *)malloc((size_t)MAX_INDICES * sizeof(uint32_t));
    r->tex_stage = (uint8_t *)malloc(TEX_STAGE_BYTES);
    r->skin_joints_stage = (uint16_t *)malloc((size_t)MAX_VERTICES * 4u * sizeof(uint16_t));
    r->skin_weights_stage = (float *)malloc((size_t)MAX_VERTICES * 4u * sizeof(float));
    r->palette_stage = (float *)malloc(64u * 16u * sizeof(float));
    r->morph_stage = (float *)malloc((size_t)MAX_VERTICES * 6u * sizeof(float));
    r->morph_row_stage = (float *)malloc((size_t)MAX_VERTICES * 4u * sizeof(float));
    if (!r->vertex_stage || !r->index_stage || !r->tex_stage || !r->skin_joints_stage ||
        !r->skin_weights_stage || !r->palette_stage || !r->morph_stage || !r->morph_row_stage) {
        *err_code = BSG_ERR_GL;
        snprintf(err, err_cap, "Could not allocate the staging buffers");
        free(r->vertex_stage);
        free(r->index_stage);
        free(r->tex_stage);
        free(r->skin_joints_stage);
        free(r->skin_weights_stage);
        free(r->palette_stage);
        free(r->morph_stage);
        free(r->morph_row_stage);
        free(r);
        return -1;
    }

    char dir[1200];
    if (bsg_find_shader_dir(dir, sizeof(dir), err, err_cap) != 0) {
        *err_code = BSG_ERR_SHADER;
        bsg_renderer_destroy(r);
        return -1;
    }

    static const char *const attrib_shadow[7] = { "a_position", "a_unused_slot1", "a_uv", "a_unused3", "a_unused4", "a_joints", "a_weights" };
    static const char *const attrib_main[7] = { "a_position", "a_normal", "a_uv", "a_tangent", "a_color", "a_joints", "a_weights" };
    static const char *const attrib_line[1] = { "a_position" };
    static const char *const attrib_batch[9] = { "a_position", "a_normal", "a_uv", "a_tangent", "a_color", "a_model0", "a_model1", "a_model2", "a_model3" };
    static const char *const attrib_shadow_batch[9] = { "a_position", "a_unused1", "a_uv", "a_unused3", "a_unused4", "a_model0", "a_model1", "a_model2", "a_model3" };
    static const char *const attrib_point[3] = { "a_position", "a_size", "a_color" };
    static const char *const attrib_line2[2] = { "a_position", "a_color" };
    if (load_program(dir, SHADER_FILES[0], SHADER_FILES[1], NULL, 0, "Sky", &r->prog_sky, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[2], SHADER_FILES[3], attrib_shadow, 7, "Shadow", &r->prog_shadow, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[4], SHADER_FILES[5], attrib_main, 7, "Main", &r->prog_main, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[6], SHADER_FILES[7], attrib_line, 1, "Lines", &r->prog_line, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[8], SHADER_FILES[5], attrib_batch, 9, "Batch", &r->prog_batch, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[9], SHADER_FILES[3], attrib_shadow_batch, 9, "ShadowBatch", &r->prog_shadow_batch, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[10], SHADER_FILES[11], NULL, 0, "Sprite", &r->prog_sprite, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[12], SHADER_FILES[13], attrib_point, 3, "Point", &r->prog_point, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[14], SHADER_FILES[15], attrib_line2, 2, "Lines2", &r->prog_line2, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[16], SHADER_FILES[17], NULL, 0, "Post", &r->prog_post, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[2], SHADER_FILES[18], attrib_shadow, 7, "ShadowVSM", &r->prog_shadow_vsm, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[9], SHADER_FILES[18], attrib_shadow_batch, 9, "ShadowVSMBatch", &r->prog_shadow_vsm_batch, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[0], SHADER_FILES[19], NULL, 0, "Blur", &r->prog_blur, err, err_cap) != 0) {
        *err_code = BSG_ERR_SHADER;
        bsg_renderer_destroy(r);
        return -1;
    }

    r->u_shadow_batch.model = uloc(r->prog_shadow_batch, "u_model");
    r->u_shadow_batch.light_view_proj = uloc(r->prog_shadow_batch, "u_light_view_proj");
    r->u_shadow_batch.uv_transform = uloc(r->prog_shadow_batch, "u_uv_transform");
    r->u_shadow_batch.uv_rotation = uloc(r->prog_shadow_batch, "u_uv_rotation");
    r->u_shadow_batch.mask_enabled = uloc(r->prog_shadow_batch, "u_mask_enabled");
    r->u_shadow_batch.base_alpha = uloc(r->prog_shadow_batch, "u_base_alpha");
    r->u_shadow_batch.mat_cutoff = uloc(r->prog_shadow_batch, "u_mat_cutoff");
    r->u_shadow_batch.albedo_map = uloc(r->prog_shadow_batch, "u_albedo_map");
    bsg_collect_shadow(r->prog_shadow_vsm, &r->u_shadow_vsm);
    bsg_collect_shadow(r->prog_shadow_vsm_batch, &r->u_shadow_vsm_batch);
    r->u_blur.moment_tex = uloc(r->prog_blur, "u_moment_tex");
    r->u_blur.layer = uloc(r->prog_blur, "u_layer");
    r->u_blur.dir = uloc(r->prog_blur, "u_dir");
    r->u_blur.texel = uloc(r->prog_blur, "u_texel");
    r->sp_view_proj = uloc(r->prog_sprite, "u_view_proj");
    r->sp_cam_right = uloc(r->prog_sprite, "u_cam_right");
    r->sp_cam_up = uloc(r->prog_sprite, "u_cam_up");
    r->sp_pos = uloc(r->prog_sprite, "u_pos");
    r->sp_size = uloc(r->prog_sprite, "u_size");
    r->sp_rot = uloc(r->prog_sprite, "u_rot");
    r->sp_color = uloc(r->prog_sprite, "u_color");
    r->sp_has_map = uloc(r->prog_sprite, "u_has_map");
    r->sp_map = uloc(r->prog_sprite, "u_map");
    r->pt_view_proj = uloc(r->prog_point, "u_view_proj");
    r->pt_camera_pos = uloc(r->prog_point, "u_camera_pos");
    r->pt_scale = uloc(r->prog_point, "u_point_scale");
    r->po_src = uloc(r->prog_post, "u_src");
    r->po_depth = uloc(r->prog_post, "u_depth");
    r->po_op = uloc(r->prog_post, "u_op");
    r->po_mode = uloc(r->prog_post, "u_mode");
    r->po_p0 = uloc(r->prog_post, "u_p0");
    r->po_p1 = uloc(r->prog_post, "u_p1");
    r->po_texel = uloc(r->prog_post, "u_texel");
    glGenBuffers(1, &r->batch_instance_buf);
    glGenVertexArrays(1, &r->point_vao);
    glGenBuffers(1, &r->point_vbo);
    glBindVertexArray(r->point_vao);
    glBindBuffer(GL_ARRAY_BUFFER, r->point_vbo);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 20, (const void *)0);
    glEnableVertexAttribArray(1);
    glVertexAttribPointer(1, 1, GL_FLOAT, GL_FALSE, 20, (const void *)12);
    glEnableVertexAttribArray(2);
    glVertexAttribIPointer(2, 1, GL_UNSIGNED_INT, 20, (const void *)16);
    glGenVertexArrays(1, &r->line2_vao);
    glGenBuffers(1, &r->line2_vbo);
    glBindVertexArray(r->line2_vao);
    glBindBuffer(GL_ARRAY_BUFFER, r->line2_vbo);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 16, (const void *)0);
    glEnableVertexAttribArray(1);
    glVertexAttribIPointer(1, 1, GL_UNSIGNED_INT, 16, (const void *)12);
    glBindVertexArray(0);
    r->batch_count = 0;
    r->instancer_revision = 0;
    r->post_w = 0;
    r->post_h = 0;
    r->u_shadow.model = uloc(r->prog_shadow, "u_model");
    r->u_shadow.light_view_proj = uloc(r->prog_shadow, "u_light_view_proj");
    r->u_shadow.uv_transform = uloc(r->prog_shadow, "u_uv_transform");
    r->u_shadow.uv_rotation = uloc(r->prog_shadow, "u_uv_rotation");
    r->u_shadow.mask_enabled = uloc(r->prog_shadow, "u_mask_enabled");
    r->u_shadow.base_alpha = uloc(r->prog_shadow, "u_base_alpha");
    r->u_shadow.mat_cutoff = uloc(r->prog_shadow, "u_mat_cutoff");
    r->u_shadow.albedo_map = uloc(r->prog_shadow, "u_albedo_map");
    r->u_shadow.skin = uloc(r->prog_shadow, "u_skin");
    r->u_shadow.morph_count = uloc(r->prog_shadow, "u_morph_count");
    r->u_shadow.morph_weights = uloc(r->prog_shadow, "u_morph_weights");
    r->u_shadow.palette = uloc(r->prog_shadow, "u_palette");
    r->u_shadow.morph_tex = uloc(r->prog_shadow, "u_morph_tex");

    SkyUniforms *sk = &r->u_sky;
    sk->bg_mode = uloc(r->prog_sky, "u_bg_mode");
    sk->linear_out = uloc(r->prog_sky, "u_linear_out");
    sk->bg_color = uloc(r->prog_sky, "u_bg_color");
    sk->env_map = uloc(r->prog_sky, "u_env_map");
    sk->fog_mode = uloc(r->prog_sky, "u_fog_mode");
    sk->fog_color = uloc(r->prog_sky, "u_fog_color");
    sk->fog_density = uloc(r->prog_sky, "u_fog_density");
    sk->fog_far = uloc(r->prog_sky, "u_fog_far");
    sk->cam_forward = uloc(r->prog_sky, "u_cam_forward");
    sk->cam_fov = uloc(r->prog_sky, "u_cam_fov");
    sk->cam_aspect = uloc(r->prog_sky, "u_cam_aspect");
    sk->cam_kind = uloc(r->prog_sky, "u_cam_kind");

    collect_main_uniforms(r->prog_main, &r->u_main);
    collect_main_uniforms(r->prog_batch, &r->u_batch);

    r->u_line.view_proj = uloc(r->prog_line, "u_view_proj");
    r->u_line.color = uloc(r->prog_line, "u_color");

    glGenVertexArrays(1, &r->empty_vao);

    glGenVertexArrays(1, &r->line_vao);
    glGenBuffers(1, &r->line_vbo);
    glBindVertexArray(r->line_vao);
    glBindBuffer(GL_ARRAY_BUFFER, r->line_vbo);
    glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(24 * 3 * sizeof(float)), NULL, GL_DYNAMIC_DRAW);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 12, (const void *)0);
    glBindVertexArray(0);

    for (int s = 0; s < BSG_FRAME_MAX_SHADOWS; s++) {
        r->shadow_tex[s] = 0;
        r->shadow_fbo[s] = 0;
        r->shadow_alloc_size[s] = 0;
        r->shadow_alloc_layers[s] = 0;
    }
    bsg_ensure_shadow_slot(r, 0, 0);

    r->meshes_valid = 0;
    r->mesh_revision = 0;
    r->mesh_count = 0;
    r->shadow_cache_valid = 0;
    r->shadow_passes = 0;
    r->shadow_skips = 0;
    r->tex_valid = 0;
    r->tex_revision = 0;
    r->env_valid = 0;
    r->env_revision = 0;
    r->active_unit = -1;

    glGenTextures(1, &r->white_tex);
    glBindTexture(GL_TEXTURE_2D, r->white_tex);
    {
        const uint8_t px[4] = { 255, 255, 255, 255 };
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, 1, 1, 0, GL_RGBA, GL_UNSIGNED_BYTE, px);
    }
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);

    glGenTextures(1, &r->dummy_float_tex);
    glBindTexture(GL_TEXTURE_2D, r->dummy_float_tex);
    {
        const float px[4] = { 0.0f, 0.0f, 0.0f, 0.0f };
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA32F, 1, 1, 0, GL_RGBA, GL_FLOAT, px);
    }
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);

    glGenTextures(1, &r->dummy_cube);
    glBindTexture(GL_TEXTURE_CUBE_MAP, r->dummy_cube);
    {
        const uint8_t px[4] = { 0, 0, 0, 255 };
        for (int f = 0; f < 6; f++) {
            glTexImage2D(GL_TEXTURE_CUBE_MAP_POSITIVE_X + f, 0, GL_RGBA8, 1, 1, 0, GL_RGBA, GL_UNSIGNED_BYTE, px);
        }
    }
    glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_R, GL_CLAMP_TO_EDGE);
    glBindTexture(GL_TEXTURE_2D, 0);
    glBindTexture(GL_TEXTURE_CUBE_MAP, 0);
    *out = r;
    return 0;
}

void bsg_renderer_destroy(BsGlRenderer *r) {
    if (!r) {
        return;
    }
    bsg_renderer_target_destroy(r);
    for (int i = 0; i < MAX_MESHES; i++) {
        if (r->meshes[i].vao) {
            glDeleteVertexArrays(1, &r->meshes[i].vao);
        }
        if (r->meshes[i].vbo) {
            glDeleteBuffers(1, &r->meshes[i].vbo);
        }
        if (r->meshes[i].ibo) {
            glDeleteBuffers(1, &r->meshes[i].ibo);
        }
        if (r->meshes[i].skin_vao) {
            glDeleteVertexArrays(1, &r->meshes[i].skin_vao);
        }
        if (r->meshes[i].joints_vbo) {
            glDeleteBuffers(1, &r->meshes[i].joints_vbo);
        }
        if (r->meshes[i].weights_vbo) {
            glDeleteBuffers(1, &r->meshes[i].weights_vbo);
        }
        if (r->morph_tex[i]) {
            glDeleteTextures(1, &r->morph_tex[i]);
        }
    }
    for (int i = 0; i < 32; i++) {
        if (r->palette_tex[i]) {
            glDeleteTextures(1, &r->palette_tex[i]);
        }
    }
    if (r->dummy_float_tex) {
        glDeleteTextures(1, &r->dummy_float_tex);
    }
    if (r->empty_vao) {
        glDeleteVertexArrays(1, &r->empty_vao);
    }
    if (r->line_vao) {
        glDeleteVertexArrays(1, &r->line_vao);
    }
    if (r->line_vbo) {
        glDeleteBuffers(1, &r->line_vbo);
    }
    for (int s = 0; s < BSG_FRAME_MAX_SHADOWS; s++) {
        if (r->shadow_tex[s]) {
            glDeleteTextures(1, &r->shadow_tex[s]);
        }
        if (r->shadow_fbo[s]) {
            glDeleteFramebuffers(1, &r->shadow_fbo[s]);
        }
    }
    if (r->prog_sky) {
        glDeleteProgram(r->prog_sky);
    }
    if (r->prog_shadow) {
        glDeleteProgram(r->prog_shadow);
    }
    if (r->prog_main) {
        glDeleteProgram(r->prog_main);
    }
    if (r->prog_line) {
        glDeleteProgram(r->prog_line);
    }
    for (int i = 0; i < MAX_TEXTURES; i++) {
        if (r->tex[i]) {
            glDeleteTextures(1, &r->tex[i]);
        }
    }
    for (int s = 0; s < ENV_SLOTS; s++) {
        if (r->env_cube[s]) {
            glDeleteTextures(1, &r->env_cube[s]);
        }
    }
    if (r->white_tex) {
        glDeleteTextures(1, &r->white_tex);
    }
    if (r->dummy_cube) {
        glDeleteTextures(1, &r->dummy_cube);
    }
    if (r->brdf_tex) {
        glDeleteTextures(1, &r->brdf_tex);
    }
    free(r->vertex_stage);
    free(r->index_stage);
    free(r->tex_stage);
    free(r->skin_joints_stage);
    free(r->skin_weights_stage);
    free(r->palette_stage);
    free(r->morph_stage);
    free(r->morph_row_stage);
    free(r);
}

int bsg_renderer_target_create(BsGlRenderer *r, int width, int height, char *err, size_t err_cap) {
    bsg_renderer_target_destroy(r);
    glGenTextures(1, &r->target_tex);
    glBindTexture(GL_TEXTURE_2D, r->target_tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, width, height, 0, GL_RGBA, GL_UNSIGNED_BYTE, NULL);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glGenRenderbuffers(1, &r->target_rbo);
    glBindRenderbuffer(GL_RENDERBUFFER, r->target_rbo);
    glRenderbufferStorage(GL_RENDERBUFFER, GL_DEPTH_COMPONENT24, width, height);
    glGenFramebuffers(1, &r->target_fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, r->target_fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, r->target_tex, 0);
    glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, r->target_rbo);
    GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    if (status != GL_FRAMEBUFFER_COMPLETE) {
        snprintf(err, err_cap, "Could not create the offscreen framebuffer (0x%x)", (unsigned)status);
        bsg_renderer_target_destroy(r);
        return -1;
    }
    r->target_w = width;
    r->target_h = height;
    return 0;
}

void bsg_renderer_target_destroy(BsGlRenderer *r) {
    if (r->target_fbo) {
        glDeleteFramebuffers(1, &r->target_fbo);
        r->target_fbo = 0;
    }
    if (r->target_tex) {
        glDeleteTextures(1, &r->target_tex);
        r->target_tex = 0;
    }
    if (r->target_rbo) {
        glDeleteRenderbuffers(1, &r->target_rbo);
        r->target_rbo = 0;
    }
    r->target_w = 0;
    r->target_h = 0;
}

uint32_t bsg_renderer_target_fbo(const BsGlRenderer *r) {
    return (uint32_t)r->target_fbo;
}

int bsg_renderer_target_read(BsGlRenderer *r, int width, int height, uint8_t *rgba) {
    if (!r->target_fbo || width != r->target_w || height != r->target_h) {
        return -1;
    }
    glBindFramebuffer(GL_FRAMEBUFFER, r->target_fbo);
    glPixelStorei(GL_PACK_ALIGNMENT, 1);
    glReadPixels(0, 0, width, height, GL_RGBA, GL_UNSIGNED_BYTE, rgba);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    size_t row = (size_t)width * 4u;
    uint8_t *tmp = (uint8_t *)malloc(row);
    if (!tmp) {
        return -1;
    }
    for (int y = 0; y < height / 2; y++) {
        uint8_t *a = rgba + (size_t)y * row;
        uint8_t *b = rgba + (size_t)(height - 1 - y) * row;
        memcpy(tmp, a, row);
        memcpy(a, b, row);
        memcpy(b, tmp, row);
    }
    free(tmp);
    return 0;
}

unsigned long long bsg_renderer_shadow_passes(const BsGlRenderer *r) { return r ? r->shadow_passes : 0; }
unsigned long long bsg_renderer_shadow_skips(const BsGlRenderer *r) { return r ? r->shadow_skips : 0; }

static void bind_2d(BsGlRenderer *r, int unit, GLuint tex);

static GLuint make_float_tex(int w, int h, const float *data) {
    GLuint t = 0;
    glGenTextures(1, &t);
    glBindTexture(GL_TEXTURE_2D, t);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA32F, w, h, 0, GL_RGBA, GL_FLOAT, data);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    return t;
}

static void sync_skin_morph(BsGlRenderer *r, const struct bloodstone_World *world) {
    uint32_t anim_rev = bs_api.anim_revision(world);
    uint32_t skin_rev = bs_api.skin_revision(world);
    uint32_t scene_rev = bs_api.scene_revision(world);
    if (!r->palette_valid || anim_rev != r->palette_anim_rev || skin_rev != r->palette_skin_rev ||
        scene_rev != r->palette_scene_rev) {
        r->palette_anim_rev = anim_rev;
        r->palette_skin_rev = skin_rev;
        r->palette_scene_rev = scene_rev;
        r->palette_valid = 1;
        uint32_t skin_count = bs_api.skin_count(world);
        for (uint32_t s = 0; s < 32; s++) {
            float info[4];
            if (s >= skin_count || bs_api.skin_info(world, (int32_t)s, info, 4) != 0 || info[0] < 0.5f) {
                if (r->palette_tex[s]) {
                    glDeleteTextures(1, &r->palette_tex[s]);
                }
                r->palette_tex[s] = 0;
                r->palette_joints[s] = 0;
                continue;
            }
            uint32_t jc = (uint32_t)info[1];
            if (jc == 0 || jc > 64 || bs_api.skin_palette(world, (int32_t)s, r->palette_stage, (size_t)jc * 16u) != 0) {
                if (r->palette_tex[s]) {
                    glDeleteTextures(1, &r->palette_tex[s]);
                }
                r->palette_tex[s] = 0;
                r->palette_joints[s] = 0;
                continue;
            }
            if (!r->palette_tex[s] || r->palette_joints[s] != (int)jc) {
                if (r->palette_tex[s]) {
                    glDeleteTextures(1, &r->palette_tex[s]);
                }
                r->palette_tex[s] = make_float_tex((int)(jc * 4u), 1, r->palette_stage);
                r->palette_joints[s] = (int)jc;
            } else {
                glBindTexture(GL_TEXTURE_2D, r->palette_tex[s]);
                glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, (GLsizei)(jc * 4u), 1, GL_RGBA, GL_FLOAT, r->palette_stage);
            }
        }
    }
    uint32_t morph_rev = bs_api.morph_revision(world);
    uint32_t mesh_rev = bs_api.mesh_revision(world);
    if (r->morph_tex_valid && morph_rev == r->morph_tex_revision && mesh_rev == r->morph_mesh_revision) {
        glBindTexture(GL_TEXTURE_2D, 0);
        memset(r->bound_2d, 0, sizeof(r->bound_2d));
        return;
    }
    r->morph_tex_revision = morph_rev;
    r->morph_mesh_revision = mesh_rev;
    r->morph_tex_valid = 1;
    for (uint32_t m = 0; m < MAX_MESHES; m++) {
        if (r->morph_tex[m]) {
            glDeleteTextures(1, &r->morph_tex[m]);
        }
        r->morph_tex[m] = 0;
        if (m >= r->mesh_count || r->meshes[m].morph_count <= 0) {
            continue;
        }
        float info[8];
        if (bs_api.mesh_info(world, (int32_t)m, info, 8) != 0) {
            continue;
        }
        uint32_t vc = (uint32_t)info[0];
        int cnt = r->meshes[m].morph_count;
        if (vc == 0 || vc > (uint32_t)MAX_VERTICES || cnt > 8) {
            continue;
        }
        int ok = 1;
        for (int t = 0; t < cnt; t++) {
            int target = bs_api.mesh_morph_target(world, (int32_t)m, (uint32_t)t);
            float minfo[4];
            if (target < 0 || bs_api.morph_info(world, target, minfo, 4) != 0 || (uint32_t)minfo[2] != vc ||
                bs_api.morph_read(world, target, r->morph_stage + (size_t)t * vc * 6u, (size_t)vc * 6u) != 0) {
                ok = 0;
                break;
            }
        }
        if (!ok) {
            continue;
        }
        GLuint tex = make_float_tex((int)vc, cnt * 2, NULL);
        for (int t = 0; t < cnt; t++) {
            const float *src = r->morph_stage + (size_t)t * vc * 6u;
            for (uint32_t v = 0; v < vc; v++) {
                r->morph_row_stage[v * 4u] = src[v * 6u];
                r->morph_row_stage[v * 4u + 1u] = src[v * 6u + 1u];
                r->morph_row_stage[v * 4u + 2u] = src[v * 6u + 2u];
                r->morph_row_stage[v * 4u + 3u] = 0.0f;
            }
            glTexSubImage2D(GL_TEXTURE_2D, 0, 0, t * 2, (GLsizei)vc, 1, GL_RGBA, GL_FLOAT, r->morph_row_stage);
            for (uint32_t v = 0; v < vc; v++) {
                r->morph_row_stage[v * 4u] = src[v * 6u + 3u];
                r->morph_row_stage[v * 4u + 1u] = src[v * 6u + 4u];
                r->morph_row_stage[v * 4u + 2u] = src[v * 6u + 5u];
                r->morph_row_stage[v * 4u + 3u] = 0.0f;
            }
            glTexSubImage2D(GL_TEXTURE_2D, 0, 0, t * 2 + 1, (GLsizei)vc, 1, GL_RGBA, GL_FLOAT, r->morph_row_stage);
        }
        r->morph_tex[m] = tex;
    }
    glBindTexture(GL_TEXTURE_2D, 0);
    memset(r->bound_2d, 0, sizeof(r->bound_2d));
}

static GLuint skin_morph_vao(BsGlRenderer *r, const struct bloodstone_World *world, const float *inst, int mesh,
                             GLint loc_skin, GLint loc_morph_count, GLint loc_morph_weights,
                             GLint loc_palette, GLint loc_morph_tex) {
    int skin = (int)inst[BSG_INST_SKIN] - 1;
    int morph_mesh = (int)inst[BSG_INST_MORPH_MESH] - 1;
    int ent = (int)inst[BSG_INST_ENTITY];
    GLuint vao = r->meshes[mesh].vao;
    if (skin >= 0 && skin < 32 && r->palette_tex[skin] && r->meshes[mesh].skin_vao) {
        glUniform1i(loc_skin, 1);
        bind_2d(r, 9, r->palette_tex[skin]);
        vao = r->meshes[mesh].skin_vao;
    } else {
        glUniform1i(loc_skin, 0);
        bind_2d(r, 9, r->dummy_float_tex);
    }
    float weights[8] = { 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f, 0.0f };
    int cnt = 0;
    if (morph_mesh >= 0 && morph_mesh < MAX_MESHES && r->morph_tex[morph_mesh] &&
        r->meshes[morph_mesh].morph_count > 0) {
        cnt = r->meshes[morph_mesh].morph_count;
        if (ent >= 0) {
            bs_api.entity_morph_weights(world, ent, weights, 8);
        }
        bind_2d(r, 10, r->morph_tex[morph_mesh]);
    } else {
        bind_2d(r, 10, r->dummy_float_tex);
    }
    glUniform1i(loc_morph_count, cnt);
    glUniform1fv(loc_morph_weights, 8, weights);
    glUniform1i(loc_palette, 9);
    glUniform1i(loc_morph_tex, 10);
    return vao;
}

void bsg_renderer_sync_meshes(BsGlRenderer *r, const struct bloodstone_World *world) {
    uint32_t revision = bs_api.mesh_revision(world);
    uint32_t count = bs_api.mesh_count(world);
    if (r->meshes_valid && revision == r->mesh_revision && count == r->mesh_count) {
        return;
    }
    for (uint32_t i = 0; i < r->mesh_count && i < (uint32_t)MAX_MESHES; i++) {
        if (r->meshes[i].vao) {
            glDeleteVertexArrays(1, &r->meshes[i].vao);
        }
        if (r->meshes[i].vbo) {
            glDeleteBuffers(1, &r->meshes[i].vbo);
        }
        if (r->meshes[i].ibo) {
            glDeleteBuffers(1, &r->meshes[i].ibo);
        }
        if (r->meshes[i].skin_vao) {
            glDeleteVertexArrays(1, &r->meshes[i].skin_vao);
        }
        if (r->meshes[i].joints_vbo) {
            glDeleteBuffers(1, &r->meshes[i].joints_vbo);
        }
        if (r->meshes[i].weights_vbo) {
            glDeleteBuffers(1, &r->meshes[i].weights_vbo);
        }
        if (r->morph_tex[i]) {
            glDeleteTextures(1, &r->morph_tex[i]);
        }
        r->meshes[i].vao = 0;
        r->meshes[i].vbo = 0;
        r->meshes[i].ibo = 0;
        r->meshes[i].index_count = 0;
        r->meshes[i].skin_vao = 0;
        r->meshes[i].joints_vbo = 0;
        r->meshes[i].weights_vbo = 0;
        r->meshes[i].skin = -1;
        r->meshes[i].morph_count = 0;
        r->morph_tex[i] = 0;
    }
    r->mesh_count = 0;
    r->mesh_revision = revision;
    r->meshes_valid = 1;
    r->shadow_cache_valid = 0;
    if (count > (uint32_t)MAX_MESHES) {
        count = (uint32_t)MAX_MESHES;
    }
    for (uint32_t i = 0; i < count; i++) {
        float info[8];
        if (bs_api.mesh_info(world, (int32_t)i, info, 8) != 0) {
            continue;
        }
        uint32_t vertex_count = (uint32_t)info[0];
        uint32_t index_count = (uint32_t)info[1];
        if (vertex_count == 0 || vertex_count > (uint32_t)MAX_VERTICES || index_count == 0 ||
            index_count > (uint32_t)MAX_INDICES) {
            continue;
        }
        if (bs_api.mesh_read(world, (int32_t)i, r->vertex_stage, (size_t)vertex_count * 64u, r->index_stage,
                             index_count) != 0) {
            continue;
        }
        GLuint vbo = 0;
        GLuint ibo = 0;
        GLuint vao = 0;
        glGenBuffers(1, &vbo);
        glBindBuffer(GL_ARRAY_BUFFER, vbo);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((size_t)vertex_count * 64u), r->vertex_stage, GL_STATIC_DRAW);
        glGenBuffers(1, &ibo);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, (GLsizeiptr)((size_t)index_count * sizeof(uint32_t)), r->index_stage,
                     GL_STATIC_DRAW);
        glGenVertexArrays(1, &vao);
        glBindVertexArray(vao);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo);
        glBindBuffer(GL_ARRAY_BUFFER, vbo);
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 64, (const void *)0);
        glEnableVertexAttribArray(1);
        glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, 64, (const void *)12);
        glEnableVertexAttribArray(2);
        glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, 64, (const void *)24);
        glEnableVertexAttribArray(3);
        glVertexAttribPointer(3, 4, GL_FLOAT, GL_FALSE, 64, (const void *)32);
        glEnableVertexAttribArray(4);
        glVertexAttribPointer(4, 4, GL_FLOAT, GL_FALSE, 64, (const void *)48);
        glBindVertexArray(0);
        r->meshes[i].vao = vao;
        r->meshes[i].vbo = vbo;
        r->meshes[i].ibo = ibo;
        r->meshes[i].index_count = index_count;
        r->meshes[i].skin = bs_api.mesh_skin(world, (int32_t)i);
        r->meshes[i].morph_count = bs_api.mesh_morph_count(world, (int32_t)i);
        if (r->meshes[i].skin >= 0 &&
            bs_api.mesh_skin_read(world, (int32_t)i, r->skin_joints_stage, (size_t)vertex_count * 4u,
                                  r->skin_weights_stage, (size_t)vertex_count * 4u) == 0) {
            GLuint jvbo = 0, wvbo = 0, svao = 0;
            glGenBuffers(1, &jvbo);
            glBindBuffer(GL_ARRAY_BUFFER, jvbo);
            glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((size_t)vertex_count * 4u * sizeof(uint16_t)),
                         r->skin_joints_stage, GL_STATIC_DRAW);
            glGenBuffers(1, &wvbo);
            glBindBuffer(GL_ARRAY_BUFFER, wvbo);
            glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((size_t)vertex_count * 4u * sizeof(float)),
                         r->skin_weights_stage, GL_STATIC_DRAW);
            glGenVertexArrays(1, &svao);
            glBindVertexArray(svao);
            glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo);
            glBindBuffer(GL_ARRAY_BUFFER, vbo);
            glEnableVertexAttribArray(0);
            glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 64, (const void *)0);
            glEnableVertexAttribArray(1);
            glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, 64, (const void *)12);
            glEnableVertexAttribArray(2);
            glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, 64, (const void *)24);
            glEnableVertexAttribArray(3);
            glVertexAttribPointer(3, 4, GL_FLOAT, GL_FALSE, 64, (const void *)32);
            glEnableVertexAttribArray(4);
            glVertexAttribPointer(4, 4, GL_FLOAT, GL_FALSE, 64, (const void *)48);
            glBindBuffer(GL_ARRAY_BUFFER, jvbo);
            glEnableVertexAttribArray(5);
            glVertexAttribIPointer(5, 4, GL_UNSIGNED_SHORT, 8, (const void *)0);
            glBindBuffer(GL_ARRAY_BUFFER, wvbo);
            glEnableVertexAttribArray(6);
            glVertexAttribPointer(6, 4, GL_FLOAT, GL_FALSE, 16, (const void *)0);
            glBindVertexArray(0);
            r->meshes[i].skin_vao = svao;
            r->meshes[i].joints_vbo = jvbo;
            r->meshes[i].weights_vbo = wvbo;
        }
    }
    r->mesh_count = count;
}

// web/gl.js の _buildSelectionLines と同じ AABB 線分（24 頂点）を作る。
static int build_selection_lines(const struct bloodstone_World *world, int selection, float *out) {
    float e[40];
    if (bs_api.entity_read(world, selection, e, 40) != 0) {
        return 0;
    }
    if (e[0] < 0.5f || e[33] < 0.5f) {
        return 0;
    }
    float info[8];
    if (bs_api.mesh_info(world, (int32_t)e[1], info, 8) != 0) {
        return 0;
    }
    float model[16];
    if (bs_api.entity_world_matrix(world, selection, model, 16) != 0) {
        return 0;
    }
    float minv[3] = { INFINITY, INFINITY, INFINITY };
    float maxv[3] = { -INFINITY, -INFINITY, -INFINITY };
    for (int c = 0; c < 8; c++) {
        float lx = (c & 1) ? info[5] : info[2];
        float ly = (c & 2) ? info[6] : info[3];
        float lz = (c & 4) ? info[7] : info[4];
        float wx = model[0] * lx + model[4] * ly + model[8] * lz + model[12];
        float wy = model[1] * lx + model[5] * ly + model[9] * lz + model[13];
        float wz = model[2] * lx + model[6] * ly + model[10] * lz + model[14];
        if (wx < minv[0]) minv[0] = wx;
        if (wy < minv[1]) minv[1] = wy;
        if (wz < minv[2]) minv[2] = wz;
        if (wx > maxv[0]) maxv[0] = wx;
        if (wy > maxv[1]) maxv[1] = wy;
        if (wz > maxv[2]) maxv[2] = wz;
    }
    for (int k = 0; k < 3; k++) {
        minv[k] -= SELECTION_MARGIN;
        maxv[k] += SELECTION_MARGIN;
    }
    static const int edges[12][2] = {
        { 0, 1 }, { 2, 3 }, { 4, 5 }, { 6, 7 },
        { 0, 2 }, { 1, 3 }, { 4, 6 }, { 5, 7 },
        { 0, 4 }, { 1, 5 }, { 2, 6 }, { 3, 7 },
    };
    int at = 0;
    for (int ei = 0; ei < 12; ei++) {
        for (int side = 0; side < 2; side++) {
            int c = edges[ei][side];
            out[at++] = (c & 1) ? maxv[0] : minv[0];
            out[at++] = (c & 2) ? maxv[1] : minv[1];
            out[at++] = (c & 4) ? maxv[2] : minv[2];
        }
    }
    return 1;
}

static void bind_2d(BsGlRenderer *r, int unit, GLuint tex) {
    if (r->active_unit != unit) {
        glActiveTexture(GL_TEXTURE0 + unit);
        r->active_unit = unit;
    }
    if (r->bound_2d[unit] != tex) {
        glBindTexture(GL_TEXTURE_2D, tex);
        r->bound_2d[unit] = tex;
    }
}

static void bind_cube(BsGlRenderer *r, int unit, GLuint tex) {
    if (r->active_unit != unit) {
        glActiveTexture(GL_TEXTURE0 + unit);
        r->active_unit = unit;
    }
    if (r->bound_cube[unit] != tex) {
        glBindTexture(GL_TEXTURE_CUBE_MAP, tex);
        r->bound_cube[unit] = tex;
    }
}

static void sync_textures(BsGlRenderer *r, const struct bloodstone_World *world) {
    uint32_t rev = bs_api.texture_revision(world);
    if (r->tex_valid && rev == r->tex_revision) {
        return;
    }
    for (int i = 0; i < MAX_TEXTURES; i++) {
        if (r->tex[i]) {
            glDeleteTextures(1, &r->tex[i]);
            r->tex[i] = 0;
        }
    }
    for (int idx = 1; idx < MAX_TEXTURES; idx++) {
        float info[8];
        if (bs_api.texture_info(world, idx, info, 8) != 0 || info[0] < 0.5f) {
            continue;
        }
        uint32_t w = (uint32_t)info[1];
        uint32_t h = (uint32_t)info[2];
        uint32_t mips = (uint32_t)info[3];
        int srgb = info[4] > 0.5f;
        if (w == 0 || h == 0 || mips == 0) {
            continue;
        }
        GLuint tex = 0;
        glGenTextures(1, &tex);
        glBindTexture(GL_TEXTURE_2D, tex);
        GLenum internal = srgb ? GL_SRGB8_ALPHA8 : GL_RGBA8;
        uint32_t lw = w, lh = h;
        for (uint32_t level = 0; level < mips; level++) {
            size_t need = (size_t)lw * lh * 4;
            if (need > TEX_STAGE_BYTES || bs_api.texture_read(world, idx, level, r->tex_stage, need) != 0) {
                break;
            }
            glTexImage2D(GL_TEXTURE_2D, (GLint)level, (GLint)internal, (GLsizei)lw, (GLsizei)lh, 0,
                         GL_RGBA, GL_UNSIGNED_BYTE, r->tex_stage);
            if (lw > 1) lw >>= 1;
            if (lh > 1) lh >>= 1;
        }
        float sp[4] = { 0.0f, 0.0f, 1.0f, 5.0f };
        bs_api.texture_sampler_info(world, idx, sp, 4);
        const GLint wraps[3] = { GL_REPEAT, GL_CLAMP_TO_EDGE, GL_MIRRORED_REPEAT };
        const GLint mags[2] = { GL_NEAREST, GL_LINEAR };
        const GLint mins[6] = { GL_NEAREST, GL_LINEAR, GL_NEAREST_MIPMAP_NEAREST, GL_LINEAR_MIPMAP_NEAREST, GL_NEAREST_MIPMAP_LINEAR, GL_LINEAR_MIPMAP_LINEAR };
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, mins[(int)sp[3]]);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, mags[(int)sp[2]]);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, wraps[(int)sp[0]]);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, wraps[(int)sp[1]]);
        r->tex[idx] = tex;
    }
    glBindTexture(GL_TEXTURE_2D, 0);
    memset(r->bound_2d, 0, sizeof(r->bound_2d));
    r->tex_revision = rev;
    r->tex_valid = 1;
    r->shadow_cache_valid = 0;
}

static void sync_environment(BsGlRenderer *r, const struct bloodstone_World *world) {
    if (!r->brdf_tex) {
        size_t need = (size_t)BRDF_SIZE * BRDF_SIZE * 4;
        if (bs_api.brdf_lut((struct bloodstone_World *)world, r->tex_stage, need) == 0) {
            glGenTextures(1, &r->brdf_tex);
            glBindTexture(GL_TEXTURE_2D, r->brdf_tex);
            glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, BRDF_SIZE, BRDF_SIZE, 0, GL_RGBA, GL_UNSIGNED_BYTE, r->tex_stage);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
            glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        }
    }
    uint32_t rev = bs_api.env_revision(world);
    if (r->env_valid && rev == r->env_revision) {
        return;
    }
    for (int s = 0; s < ENV_SLOTS; s++) {
        if (r->env_cube[s]) {
            glDeleteTextures(1, &r->env_cube[s]);
            r->env_cube[s] = 0;
        }
        float info[8];
        if (bs_api.env_info(world, (uint32_t)s, info, 8) != 0 || info[0] < 0.5f) {
            continue;
        }
        GLuint tex = 0;
        glGenTextures(1, &tex);
        glBindTexture(GL_TEXTURE_CUBE_MAP, tex);
        for (int level = 0; level < ENV_LEVELS; level++) {
            uint32_t dim = (uint32_t)(64 >> level);
            if (dim == 0) dim = 1;
            size_t need = (size_t)dim * dim * 4;
            for (int face = 0; face < 6; face++) {
                if (bs_api.env_read(world, (uint32_t)s, (uint32_t)face, (uint32_t)level, r->tex_stage, need) != 0) {
                    continue;
                }
                glTexImage2D(GL_TEXTURE_CUBE_MAP_POSITIVE_X + face, level, GL_RGBA8, (GLsizei)dim, (GLsizei)dim, 0,
                             GL_RGBA, GL_UNSIGNED_BYTE, r->tex_stage);
            }
        }
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_R, GL_CLAMP_TO_EDGE);
        r->env_cube[s] = tex;
    }
    glBindTexture(GL_TEXTURE_CUBE_MAP, 0);
    memset(r->bound_cube, 0, sizeof(r->bound_cube));
    r->env_revision = rev;
    r->env_valid = 1;
}

static GLuint env_cube_for_frame(BsGlRenderer *r, const float *frame) {
    int active = (int)frame[BSG_HDR_ENV_MAP];
    if (active >= 1 && active <= ENV_SLOTS && r->env_cube[active - 1]) {
        return r->env_cube[active - 1];
    }
    for (int s = 0; s < ENV_SLOTS; s++) {
        if (r->env_cube[s]) {
            return r->env_cube[s];
        }
    }
    return r->dummy_cube;
}

static GLuint map_tex(BsGlRenderer *r, int enabled, int id) {
    if (enabled && id >= 1 && id < MAX_TEXTURES && r->tex[id]) {
        return r->tex[id];
    }
    return r->white_tex;
}


static void sync_batches(BsGlRenderer *r, const struct bloodstone_World *world, const float *frame) {
    uint32_t rev = bs_api.instancer_revision(world);
    if (rev == r->instancer_revision && r->batch_count == (int)frame[BSG_HDR_BATCH_COUNT]) return;
    r->instancer_revision = rev;
    int desc_base = (int)frame[BSG_HDR_BATCH_OFFSET];
    int desc_count = (int)frame[BSG_HDR_BATCH_COUNT];
    if (desc_count < 0) desc_count = 0;
    if (desc_count > BSG_MAX_BATCHES) desc_count = BSG_MAX_BATCHES;
    int mat_off = (int)frame[BSG_HDR_BATCH_MATRIX_OFFSET];
    int mat_count = (int)frame[BSG_HDR_BATCH_MATRIX_COUNT];
    if (mat_count < 0) mat_count = 0;
    if (mat_count > BSG_MAX_BATCH_INSTANCES) mat_count = BSG_MAX_BATCH_INSTANCES;
    r->batch_count = desc_count;
    for (int i = 0; i < desc_count; i++) {
        const float *d = frame + desc_base + i * BSG_FRAME_BATCH_WORDS;
        r->batch_mesh[i] = (int)d[0];
        r->batch_mat[i] = (int)d[1];
        r->batch_count_arr[i] = (int)d[2];
        r->batch_off[i] = (int)d[3];
        r->batch_cast[i] = (int)d[4];
    }
    glBindBuffer(GL_ARRAY_BUFFER, r->batch_instance_buf);
    glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((size_t)mat_count * 16 * sizeof(float)), frame + mat_off, GL_DYNAMIC_DRAW);
    glBindBuffer(GL_ARRAY_BUFFER, 0);
    for (int i = 0; i < MAX_MESHES; i++) {
        if (r->batch_vao[i]) { glDeleteVertexArrays(1, &r->batch_vao[i]); r->batch_vao[i] = 0; }
    }
    r->shadow_cache_valid = 0;
}

static GLuint batch_vao(BsGlRenderer *r, int mesh_idx) {
    if (mesh_idx < 0 || mesh_idx >= MAX_MESHES) return 0;
    if (r->batch_vao[mesh_idx]) return r->batch_vao[mesh_idx];
    if (!r->meshes[mesh_idx].vao) return 0;
    GLuint vao = 0;
    glGenVertexArrays(1, &vao);
    glBindVertexArray(vao);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, r->meshes[mesh_idx].ibo);
    glBindBuffer(GL_ARRAY_BUFFER, r->meshes[mesh_idx].vbo);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 64, (const void *)0);
    glEnableVertexAttribArray(1);
    glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, 64, (const void *)12);
    glEnableVertexAttribArray(2);
    glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, 64, (const void *)24);
    glEnableVertexAttribArray(3);
    glVertexAttribPointer(3, 4, GL_FLOAT, GL_FALSE, 64, (const void *)32);
    glEnableVertexAttribArray(4);
    glVertexAttribPointer(4, 4, GL_FLOAT, GL_FALSE, 64, (const void *)48);
    glBindBuffer(GL_ARRAY_BUFFER, r->batch_instance_buf);
    for (int a = 5; a < 9; a++) {
        glEnableVertexAttribArray(a);
        glVertexAttribPointer(a, 4, GL_FLOAT, GL_FALSE, 64, (const void *)(uintptr_t)((a - 5) * 16));
        glVertexAttribDivisor(a, 1);
    }
    glBindVertexArray(0);
    r->batch_vao[mesh_idx] = vao;
    return vao;
}

static void ensure_post(BsGlRenderer *r, int w, int h) {
    if (r->post_w == w && r->post_h == h && r->post_fbo[0]) return;
    for (int i = 0; i < 2; i++) {
        if (r->post_fbo[i]) glDeleteFramebuffers(1, &r->post_fbo[i]);
        if (r->post_tex[i]) glDeleteTextures(1, &r->post_tex[i]);
        if (r->post_depth[i]) glDeleteTextures(1, &r->post_depth[i]);
        glGenTextures(1, &r->post_tex[i]);
        glBindTexture(GL_TEXTURE_2D, r->post_tex[i]);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, NULL);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        glGenTextures(1, &r->post_depth[i]);
        glBindTexture(GL_TEXTURE_2D, r->post_depth[i]);
        glTexImage2D(GL_TEXTURE_2D, 0, GL_DEPTH_COMPONENT24, w, h, 0, GL_DEPTH_COMPONENT, GL_UNSIGNED_INT, NULL);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
        glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
        glGenFramebuffers(1, &r->post_fbo[i]);
        glBindFramebuffer(GL_FRAMEBUFFER, r->post_fbo[i]);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, r->post_tex[i], 0);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, r->post_depth[i], 0);
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
    }
    r->post_w = w;
    r->post_h = h;
    memset(r->bound_2d, 0, sizeof(r->bound_2d));
    r->active_unit = -1;
}

static void ensure_scene_copy(BsGlRenderer *r, int w, int h) {
    if (r->scene_copy_w == w && r->scene_copy_h == h && r->scene_copy_fbo) return;
    if (r->scene_copy_fbo) glDeleteFramebuffers(1, &r->scene_copy_fbo);
    if (r->scene_copy_tex) glDeleteTextures(1, &r->scene_copy_tex);
    glGenTextures(1, &r->scene_copy_tex);
    glBindTexture(GL_TEXTURE_2D, r->scene_copy_tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_RGBA8, w, h, 0, GL_RGBA, GL_UNSIGNED_BYTE, NULL);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glGenFramebuffers(1, &r->scene_copy_fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, r->scene_copy_fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, r->scene_copy_tex, 0);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    r->scene_copy_w = w;
    r->scene_copy_h = h;
    memset(r->bound_2d, 0, sizeof(r->bound_2d));
    r->active_unit = -1;
}

static void present_linear_gl(BsGlRenderer *r, GLuint src, int w, int h, GLuint final_fbo) {
    glDisable(GL_DEPTH_TEST);
    glDepthMask(GL_FALSE);
    glDisable(GL_BLEND);
    glDisable(GL_CULL_FACE);
    glUseProgram(r->prog_post);
    glUniform1i(r->po_src, 0);
    glUniform2f(r->po_texel, 1.0f / (float)w, 1.0f / (float)h);
    glUniform1i(r->po_op, 0);
    glUniform1i(r->po_mode, 0);
    glUniform4f(r->po_p0, 1.0f, 2.2f, 1.0f, 0.0f);
    glUniform4f(r->po_p1, 0, 0, 0, 0);
    glBindVertexArray(r->empty_vao);
    glBindFramebuffer(GL_FRAMEBUFFER, final_fbo);
    glViewport(0, 0, w, h);
    glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, src);
    r->bound_2d[0] = src;
    r->active_unit = 0;
    glDrawArrays(GL_TRIANGLES, 0, 3);
    glDepthMask(GL_TRUE);
}

static void ensure_rt(BsGlRenderer *r, int slot, const float *info) {
    int w = (int)info[1], h = (int)info[2], samples = (int)info[3], format = (int)info[4], depth = (int)info[5];
    char sig[40];
    snprintf(sig, sizeof(sig), "%dx%dx%dx%dx%d", w, h, samples, format, depth);
    if (r->rt_fbo[slot] && strcmp(r->rt_sig[slot], sig) == 0) return;
    if (r->rt_fbo[slot]) glDeleteFramebuffers(1, &r->rt_fbo[slot]);
    if (r->rt_resolve_fbo[slot] && r->rt_resolve_fbo[slot] != r->rt_fbo[slot]) glDeleteFramebuffers(1, &r->rt_resolve_fbo[slot]);
    if (r->rt_tex[slot]) glDeleteTextures(1, &r->rt_tex[slot]);
    if (r->rt_depth[slot]) glDeleteRenderbuffers(1, &r->rt_depth[slot]);
    if (r->rt_msaa_color[slot]) glDeleteRenderbuffers(1, &r->rt_msaa_color[slot]);
    if (r->rt_msaa_depth[slot]) glDeleteRenderbuffers(1, &r->rt_msaa_depth[slot]);
    GLenum internal = format == 2 ? GL_RGBA32F : format == 1 ? GL_RGBA16F : GL_RGBA8;
    GLenum type = format == 2 ? GL_FLOAT : format == 1 ? GL_HALF_FLOAT : GL_UNSIGNED_BYTE;
    GLenum depthInternal = depth == 1 ? GL_DEPTH_COMPONENT32F : GL_DEPTH_COMPONENT24;
    glGenTextures(1, &r->rt_tex[slot]);
    glBindTexture(GL_TEXTURE_2D, r->rt_tex[slot]);
    glTexImage2D(GL_TEXTURE_2D, 0, internal, w, h, 0, GL_RGBA, type, NULL);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    if (samples > 1) {
        glGenRenderbuffers(1, &r->rt_msaa_color[slot]);
        glBindRenderbuffer(GL_RENDERBUFFER, r->rt_msaa_color[slot]);
        glRenderbufferStorageMultisample(GL_RENDERBUFFER, samples, internal, w, h);
        glGenRenderbuffers(1, &r->rt_msaa_depth[slot]);
        glBindRenderbuffer(GL_RENDERBUFFER, r->rt_msaa_depth[slot]);
        glRenderbufferStorageMultisample(GL_RENDERBUFFER, samples, depthInternal, w, h);
        glGenFramebuffers(1, &r->rt_fbo[slot]);
        glBindFramebuffer(GL_FRAMEBUFFER, r->rt_fbo[slot]);
        glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_RENDERBUFFER, r->rt_msaa_color[slot]);
        glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, r->rt_msaa_depth[slot]);
        glGenFramebuffers(1, &r->rt_resolve_fbo[slot]);
        glBindFramebuffer(GL_FRAMEBUFFER, r->rt_resolve_fbo[slot]);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, r->rt_tex[slot], 0);
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        r->rt_depth[slot] = 0;
    } else {
        glGenRenderbuffers(1, &r->rt_depth[slot]);
        glBindRenderbuffer(GL_RENDERBUFFER, r->rt_depth[slot]);
        glRenderbufferStorage(GL_RENDERBUFFER, depthInternal, w, h);
        glGenFramebuffers(1, &r->rt_fbo[slot]);
        glBindFramebuffer(GL_FRAMEBUFFER, r->rt_fbo[slot]);
        glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, r->rt_tex[slot], 0);
        glFramebufferRenderbuffer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_RENDERBUFFER, r->rt_depth[slot]);
        glBindFramebuffer(GL_FRAMEBUFFER, 0);
        r->rt_resolve_fbo[slot] = r->rt_fbo[slot];
        r->rt_msaa_color[slot] = 0;
        r->rt_msaa_depth[slot] = 0;
    }
    snprintf(r->rt_sig[slot], sizeof(r->rt_sig[slot]), "%s", sig);
    r->rt_samples[slot] = samples;
    r->rt_format[slot] = format;
    memset(r->bound_2d, 0, sizeof(r->bound_2d));
    r->active_unit = -1;
}

static void present_rt(BsGlRenderer *r, int slot, const float *info, int w, int h, GLuint final_fbo) {
    glDisable(GL_DEPTH_TEST);
    glDepthMask(GL_FALSE);
    glDisable(GL_BLEND);
    glDisable(GL_CULL_FACE);
    int format = (int)info[4];
    if (format == 0) {
        glBindFramebuffer(GL_READ_FRAMEBUFFER, r->rt_resolve_fbo[slot]);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, final_fbo);
        glBlitFramebuffer(0, 0, (int)info[1], (int)info[2], 0, 0, w, h, GL_COLOR_BUFFER_BIT, GL_LINEAR);
        glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
        glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
    } else {
        glBindFramebuffer(GL_FRAMEBUFFER, final_fbo);
        glViewport(0, 0, w, h);
        glUseProgram(r->prog_post);
        glUniform1i(r->po_src, 0);
        glUniform2f(r->po_texel, 1.0f / (float)w, 1.0f / (float)h);
        glUniform1i(r->po_op, 0);
        glUniform1i(r->po_mode, 0);
        glUniform4f(r->po_p0, 1, 2.2, 1, 0);
        glUniform4f(r->po_p1, 0, 0, 0, 0);
        glBindVertexArray(r->empty_vao);
        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, r->rt_tex[slot]);
        r->bound_2d[0] = r->rt_tex[slot];
        r->active_unit = 0;
        glDrawArrays(GL_TRIANGLES, 0, 3);
    }
    glDepthMask(GL_TRUE);
}


static void bsg_upload_csm(BsGlRenderer *r, MainUniforms *u, const float *frame) {
    int shadow_base = (int)frame[102];
    int shadow_count = (int)frame[103];
    if (shadow_count > BSG_FRAME_MAX_SHADOWS) shadow_count = BSG_FRAME_MAX_SHADOWS;
    float splits[4] = { 0.0f, 0.0f, 0.0f, 0.0f };
    for (int s = 0; s < shadow_count; s++) {
        int soff = shadow_base + s * BSG_FRAME_SHADOW_STRIDE;
        if ((int)frame[soff + BSG_SHADOW_TYPE] == 2) {
            for (int k = 0; k < 4; k++) splits[k] = frame[soff + BSG_SHADOW_POS_X + k];
            break;
        }
    }
    glUniform4f(u->csm_splits, splits[0], splits[1], splits[2], splits[3]);
    glUniform3f(u->csm_cam_fwd, r->cam_fwd[0], r->cam_fwd[1], r->cam_fwd[2]);
}

static void set_probe_uniforms_gl(MainUniforms *u, const float *frame) {
    int base = (int)frame[BSG_HDR_PROBE_OFFSET];
    int on = (int)frame[BSG_HDR_PROBE_COUNT] > 0;
    glUniform1i(u->probe_active, on ? 1 : 0);
    float sh[36];
    memset(sh, 0, sizeof(sh));
    if (on) {
        for (int i = 0; i < 9; i++) {
            const float *c = frame + base + 1 + i * 3;
            sh[i * 4] = c[0];
            sh[i * 4 + 1] = c[1];
            sh[i * 4 + 2] = c[2];
        }
    }
    glUniform4fv(u->probe_sh, 9, sh);
}

static void set_frame_uniforms_gl(BsGlRenderer *r, MainUniforms *u, const float *frame, int width, int height) {
    int light_base = (int)frame[BSG_HDR_SECTION_TABLE + 0];
    int light_count = (int)frame[BSG_HDR_SECTION_TABLE + 1];
    if (light_count > 32) light_count = 32;
    int shadow_base = (int)frame[BSG_HDR_SECTION_TABLE + 6];
    int shadow_count = (int)frame[BSG_HDR_SECTION_TABLE + 7];
    if (shadow_count > BSG_FRAME_MAX_SHADOWS) shadow_count = BSG_FRAME_MAX_SHADOWS;
    glUniform3f(u->camera_pos, frame[8], frame[9], frame[10]);
    glUniform3f(u->ambient_sky, frame[11], frame[12], frame[13]);
    glUniform3f(u->ambient_ground, frame[14], frame[15], frame[16]);
    glUniform1f(u->ambient_intensity, frame[17]);
    set_probe_uniforms_gl(u, frame);
    glUniform1i(u->shadow_count, shadow_count);
    float vp[BSG_FRAME_MAX_SHADOWS * BSG_SHADOW_FACES * 16];
    float texel[BSG_FRAME_MAX_SHADOWS * 4];
    float meta[BSG_FRAME_MAX_SHADOWS * 4];
    memset(vp, 0, sizeof(vp));
    memset(texel, 0, sizeof(texel));
    memset(meta, 0, sizeof(meta));
    for (int s = 0; s < shadow_count; s++) {
        int soff = shadow_base + s * BSG_FRAME_SHADOW_STRIDE;
        for (int k = 0; k < 4; k++) texel[s * 4 + k] = frame[soff + 1 + k];
        int stype = (int)frame[soff + BSG_SHADOW_TYPE];
        meta[s * 4 + 0] = (float)stype;
        meta[s * 4 + 1] = frame[soff + BSG_SHADOW_POS_X];
        meta[s * 4 + 2] = frame[soff + BSG_SHADOW_POS_Y];
        meta[s * 4 + 3] = frame[soff + BSG_SHADOW_POS_Z];
        int faces = stype == 1 ? BSG_SHADOW_FACES : (stype == 2 ? BSG_CSM_FACES : 1);
        for (int f = 0; f < faces; f++) {
            for (int k = 0; k < 16; k++) vp[(s * BSG_SHADOW_FACES + f) * 16 + k] = frame[soff + 8 + f * 16 + k];
        }
    }
    glUniformMatrix4fv(u->shadow_vp, BSG_FRAME_MAX_SHADOWS * BSG_SHADOW_FACES, GL_FALSE, vp);
    glUniform4fv(u->shadow_texel, BSG_FRAME_MAX_SHADOWS, texel);
    glUniform4fv(u->shadow_meta, BSG_FRAME_MAX_SHADOWS, meta);
    bsg_upload_csm(r, u, frame);
    float dir_dir[12], dir_col[12], dir_int[4]; int dir_sh[4];
    float pt_pos[24], pt_col[24], pt_int[8], pt_range[8]; int pt_sh[8];
    float sp_pos[24], sp_dir[24], sp_col[24], sp_int[8], sp_range[8], sp_inner[8], sp_outer[8]; int sp_sh[8];
    float hm_sky[6], hm_ground[6], hm_int[2];
    memset(dir_dir, 0, sizeof(dir_dir)); memset(dir_col, 0, sizeof(dir_col)); memset(dir_int, 0, sizeof(dir_int)); memset(dir_sh, 0, sizeof(dir_sh));
    memset(pt_pos, 0, sizeof(pt_pos)); memset(pt_col, 0, sizeof(pt_col)); memset(pt_int, 0, sizeof(pt_int)); memset(pt_range, 0, sizeof(pt_range)); memset(pt_sh, 0, sizeof(pt_sh));
    memset(sp_pos, 0, sizeof(sp_pos)); memset(sp_dir, 0, sizeof(sp_dir)); memset(sp_col, 0, sizeof(sp_col)); memset(sp_int, 0, sizeof(sp_int));
    memset(sp_range, 0, sizeof(sp_range)); memset(sp_inner, 0, sizeof(sp_inner)); memset(sp_outer, 0, sizeof(sp_outer)); memset(sp_sh, 0, sizeof(sp_sh));
    memset(hm_sky, 0, sizeof(hm_sky)); memset(hm_ground, 0, sizeof(hm_ground)); memset(hm_int, 0, sizeof(hm_int));
    int dn = 0, pn = 0, sn = 0, hn = 0;
    for (int i = 0; i < light_count; i++) {
        int off = light_base + i * BSG_FRAME_LIGHT_STRIDE;
        int kind = (int)frame[off];
        int slot = (int)frame[off + 16];
        if (kind == 0 && dn < 4) {
            int k = dn++;
            for (int j = 0; j < 3; j++) { dir_dir[k * 3 + j] = frame[off + 6 + j]; dir_col[k * 3 + j] = frame[off + 9 + j]; }
            dir_int[k] = frame[off + 12]; dir_sh[k] = slot;
        } else if (kind == 1 && pn < 8) {
            int k = pn++;
            for (int j = 0; j < 3; j++) { pt_pos[k * 3 + j] = frame[off + 3 + j]; pt_col[k * 3 + j] = frame[off + 9 + j]; }
            pt_int[k] = frame[off + 12]; pt_range[k] = frame[off + 13]; pt_sh[k] = slot;
        } else if (kind == 2 && sn < 8) {
            int k = sn++;
            for (int j = 0; j < 3; j++) { sp_pos[k * 3 + j] = frame[off + 3 + j]; sp_dir[k * 3 + j] = frame[off + 6 + j]; sp_col[k * 3 + j] = frame[off + 9 + j]; }
            sp_int[k] = frame[off + 12]; sp_range[k] = frame[off + 13]; sp_inner[k] = frame[off + 14]; sp_outer[k] = frame[off + 15]; sp_sh[k] = slot;
        } else if (kind == 3 && hn < 2) {
            int k = hn++;
            for (int j = 0; j < 3; j++) { hm_ground[k * 3 + j] = frame[off + 6 + j]; hm_sky[k * 3 + j] = frame[off + 9 + j]; }
            hm_int[k] = frame[off + 12];
        }
    }
    glUniform1i(u->dir_count, dn);
    glUniform3fv(u->dir_direction, 4, dir_dir);
    glUniform3fv(u->dir_color, 4, dir_col);
    glUniform1fv(u->dir_intensity, 4, dir_int);
    glUniform1iv(u->dir_shadow, 4, dir_sh);
    glUniform1i(u->point_count, pn);
    glUniform3fv(u->point_pos, 8, pt_pos);
    glUniform3fv(u->point_color, 8, pt_col);
    glUniform1fv(u->point_intensity, 8, pt_int);
    glUniform1fv(u->point_range, 8, pt_range);
    glUniform1iv(u->point_shadow, 8, pt_sh);
    glUniform1i(u->spot_count, sn);
    glUniform3fv(u->spot_pos, 8, sp_pos);
    glUniform3fv(u->spot_dir, 8, sp_dir);
    glUniform3fv(u->spot_color, 8, sp_col);
    glUniform1fv(u->spot_intensity, 8, sp_int);
    glUniform1fv(u->spot_range, 8, sp_range);
    glUniform1fv(u->spot_inner, 8, sp_inner);
    glUniform1fv(u->spot_outer, 8, sp_outer);
    glUniform1iv(u->spot_shadow, 8, sp_sh);
    glUniform1i(u->hemi_count, hn);
    glUniform3fv(u->hemi_sky, 2, hm_sky);
    glUniform3fv(u->hemi_ground, 2, hm_ground);
    glUniform1fv(u->hemi_intensity, 2, hm_int);
    glUniform1i(u->view_mode, (int)frame[7]);
    glUniform1f(u->time, frame[6]);
    glUniform1i(u->env_active, (int)frame[84]);
    glUniform1i(u->fog_mode, (int)frame[85]);
    glUniform3f(u->fog_color, frame[18], frame[19], frame[20]);
    glUniform1f(u->fog_density, frame[21]);
    glUniform1f(u->fog_near, frame[22]);
    glUniform1f(u->fog_far, frame[23]);
    (void)width; (void)height;
}

static int set_mat_uniforms_gl(BsGlRenderer *r, MainUniforms *u, const float *frame, int mat_base, int mat_idx) {
    int flags = 0;
    float bc[4] = {1,1,1,1}; float met = 0, rough = 0.5f; float em[3] = {0,0,0}; float ems = 0;
    float params[4] = {0,0,0,0}; int kind = 0; float cutoff = 0.5f, ns = 1, os = 1; float uvt[4] = {0,0,1,1}; float uvr[4] = {1,0,0,1};
    float cc = 0, ccr = 0, spec_int = 1, ior = 1.5f;
    float spec_col[3] = {1,1,1}; float sh = 0, sh_r = 0; float sh_col[3] = {0,0,0};
    float aniso = 0, aniso_rot = 0;
    float irid = 0, irid_ior = 1, irid_thick = 0;
    float trans = 0, thick = 0, att_dist = 0, att_col[3] = {0,0,0}, disp = 0;
    int maps[5] = {0,0,0,0,0};
    if (mat_idx >= 0) {
        const float *M = frame + mat_base + mat_idx * BSG_FRAME_MATERIAL_STRIDE;
        kind = (int)M[0];
        for (int j = 0; j < 4; j++) bc[j] = M[1 + j];
        met = M[5]; rough = M[6];
        for (int j = 0; j < 3; j++) em[j] = M[7 + j];
        ems = M[10];
        for (int j = 0; j < 4; j++) params[j] = M[11 + j];
        flags = (int)M[15];
        for (int j = 0; j < 5; j++) maps[j] = (int)M[16 + j];
        cutoff = M[21]; ns = M[22]; os = M[23];
        for (int j = 0; j < 4; j++) uvt[j] = M[24 + j];
        for (int j = 0; j < 4; j++) uvr[j] = M[28 + j];
        cc = M[32]; ccr = M[33]; ior = M[45]; spec_int = M[46];
        for (int j = 0; j < 3; j++) spec_col[j] = M[47 + j];
        sh = M[34]; sh_r = M[35];
        for (int j = 0; j < 3; j++) sh_col[j] = M[36 + j];
        aniso = M[43]; aniso_rot = M[44];
        irid = M[39]; irid_ior = M[40]; irid_thick = M[42];
        trans = M[51]; thick = M[52]; att_dist = M[53]; disp = M[50];
        for (int j = 0; j < 3; j++) att_col[j] = M[54 + j];
    }
    glUniform1i(u->mat_kind, kind);
    glUniform1i(u->mat_flags, flags);
    glUniform4f(u->base_color, bc[0], bc[1], bc[2], bc[3]);
    glUniform1f(u->metallic, met);
    glUniform1f(u->roughness, rough);
    glUniform3f(u->emissive, em[0], em[1], em[2]);
    glUniform1f(u->emissive_strength, ems);
    glUniform4f(u->params, params[0], params[1], params[2], params[3]);
    glUniform1f(u->alpha_cutoff, cutoff);
    glUniform1f(u->normal_scale, ns);
    glUniform1f(u->occlusion_strength, os);
    glUniform4f(u->uv_transform, uvt[0], uvt[1], uvt[2], uvt[3]);
    glUniform4f(u->uv_rotation, uvr[0], uvr[1], uvr[2], uvr[3]);
    glUniform1f(u->clearcoat, cc);
    glUniform1f(u->clearcoat_roughness, ccr);
    glUniform1f(u->specular_intensity, spec_int);
    glUniform1f(u->ior, ior);
    glUniform3f(u->specular_color, spec_col[0], spec_col[1], spec_col[2]);
    glUniform1f(u->sheen, sh);
    glUniform1f(u->sheen_roughness, sh_r);
    glUniform3f(u->sheen_color, sh_col[0], sh_col[1], sh_col[2]);
    glUniform1f(u->anisotropy, aniso);
    glUniform1f(u->anisotropy_rotation, aniso_rot);
    glUniform1f(u->iridescence, irid);
    glUniform1f(u->iridescence_ior, irid_ior);
    glUniform1f(u->iridescence_thickness, irid_thick);
    glUniform1f(u->transmission, trans);
    glUniform1f(u->thickness, thick);
    glUniform1f(u->attenuation_distance, att_dist);
    glUniform3f(u->attenuation_color, att_col[0], att_col[1], att_col[2]);
    glUniform1f(u->dispersion, disp);
    for (int j = 0; j < 5; j++) {
        GLuint tex = r->white_tex;
        if ((flags & (16 << j)) && maps[j] > 0 && maps[j] < MAX_TEXTURES && r->tex[maps[j]]) tex = r->tex[maps[j]];
        bind_2d(r, 4 + j, tex);
    }
    return flags;
}

static void apply_state_gl(int flags) {
    int want_blend = (flags & 2) && !(flags & 1);
    if (want_blend) {
        glEnable(GL_BLEND);
        glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ZERO, GL_ONE);
    } else {
        glDisable(GL_BLEND);
    }
    glDepthMask(want_blend ? GL_FALSE : GL_TRUE);
    if (flags & 4) { glEnable(GL_CULL_FACE); glCullFace(GL_BACK); glFrontFace(GL_CCW); }
    else glDisable(GL_CULL_FACE);
}

static void draw_batches_gl(BsGlRenderer *r, const float *frame, int mat_base, int mat_count, int width, int height, int linear_out) {
    if (r->batch_count == 0) return;
    glUseProgram(r->prog_batch);
    set_frame_uniforms_gl(r, &r->u_batch, frame, width, height);
    glUniform1i(r->u_batch.linear_out, linear_out);
    glUniformMatrix4fv(r->u_batch.view_proj, 1, GL_FALSE, frame + BSG_HDR_VIEW_PROJ);
    glUniform1i(r->u_batch.shadow_map0, 0);
    glUniform1i(r->u_batch.shadow_map1, 1);
    glUniform1i(r->u_batch.shadow_map2, 11);
    glUniform1i(r->u_batch.shadow_map3, 12);
    glUniform1i(r->u_batch.env_map, 2);
    glUniform1i(r->u_batch.brdf_lut, 3);
    glUniform1i(r->u_batch.albedo_map, 4);
    glUniform1i(r->u_batch.metal_rough_map, 5);
    glUniform1i(r->u_batch.normal_map, 6);
    glUniform1i(r->u_batch.occlusion_map, 7);
    glUniform1i(r->u_batch.emissive_map, 8);
    glActiveTexture(GL_TEXTURE13);
    glBindTexture(GL_TEXTURE_2D, r->white_tex);
    glUniform1i(r->u_batch.scene_color, 13);
    glActiveTexture(GL_TEXTURE0);
    for (int i = 0; i < r->batch_count; i++) {
        int mesh = r->batch_mesh[i];
        int count = r->batch_count_arr[i];
        if (mesh < 0 || mesh >= MAX_MESHES || !r->meshes[mesh].vao || count <= 0) continue;
        GLuint vao = batch_vao(r, mesh);
        if (!vao) continue;
        int mat_idx = r->batch_mat[i];
        if (mat_count > 0) { if (mat_idx < 0 || mat_idx >= mat_count) mat_idx = 0; } else mat_idx = -1;
        int flags = set_mat_uniforms_gl(r, &r->u_batch, frame, mat_base, mat_idx);
        apply_state_gl(flags);
        glBindVertexArray(vao);
        glDrawElementsInstanced(GL_TRIANGLES, (GLsizei)r->meshes[mesh].index_count, GL_UNSIGNED_INT, (const void *)0, (GLsizei)count);
    }
}

static void draw_sprites_points_lines_gl(BsGlRenderer *r, const struct bloodstone_World *world, const float *frame, int width, int height) {
    float fx = frame[8], fy = frame[9], fz = frame[10];
    float cam[20];
    memset(cam, 0, sizeof(cam));
    bs_api.camera_info(world, (int32_t)bs_api.camera_active(world), cam, 20);
    (void)fx; (void)fy; (void)fz;
    float fwd[3] = {cam[14], cam[15], cam[16]};
    float fl = sqrtf(fwd[0]*fwd[0]+fwd[1]*fwd[1]+fwd[2]*fwd[2]);
    if (fl < 1e-6f) fl = 1;
    fwd[0]/=fl; fwd[1]/=fl; fwd[2]/=fl;
    float upref[3] = {0,1,0};
    if (fabsf(fwd[1]) > 0.999f) { upref[0]=0; upref[1]=0; upref[2]=-1; }
    float right[3] = { fwd[1]*upref[2]-fwd[2]*upref[1], fwd[2]*upref[0]-fwd[0]*upref[2], fwd[0]*upref[1]-fwd[1]*upref[0] };
    float rl = sqrtf(right[0]*right[0]+right[1]*right[1]+right[2]*right[2]);
    if (rl < 1e-6f) rl = 1;
    right[0]/=rl; right[1]/=rl; right[2]/=rl;
    float up[3] = { right[1]*fwd[2]-right[2]*fwd[1], right[2]*fwd[0]-right[0]*fwd[2], right[0]*fwd[1]-right[1]*fwd[0] };
    int spr_base = (int)frame[BSG_HDR_SPRITE_OFFSET];
    int spr_count = (int)frame[BSG_HDR_SPRITE_COUNT];
    if (spr_count > BSG_MAX_SPRITES) spr_count = BSG_MAX_SPRITES;
    if (spr_count > 0) {
        glUseProgram(r->prog_sprite);
        glUniformMatrix4fv(r->sp_view_proj, 1, GL_FALSE, frame + BSG_HDR_VIEW_PROJ);
        glUniform3f(r->sp_cam_right, right[0], right[1], right[2]);
        glUniform3f(r->sp_cam_up, up[0], up[1], up[2]);
        glUniform1i(r->sp_map, 4);
        glEnable(GL_BLEND);
        glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ZERO, GL_ONE);
        glEnable(GL_DEPTH_TEST);
        glDepthMask(GL_FALSE);
        glDisable(GL_CULL_FACE);
        glBindVertexArray(r->empty_vao);
        for (int i = 0; i < spr_count; i++) {
            const float *sp = frame + spr_base + i * BSG_FRAME_SPRITE_WORDS;
            glUniform3f(r->sp_pos, sp[0], sp[1], sp[2]);
            glUniform1f(r->sp_size, sp[3]);
            glUniform1f(r->sp_rot, sp[4]);
            glUniform4f(r->sp_color, sp[5], sp[6], sp[7], sp[8]);
            int texid = (int)sp[9];
            GLuint tex = r->white_tex; int has = 0;
            if (texid > 0 && texid < MAX_TEXTURES && r->tex[texid]) { tex = r->tex[texid]; has = 1; }
            glUniform1i(r->sp_has_map, has);
            bind_2d(r, 4, tex);
            glDrawArrays(GL_TRIANGLES, 0, 6);
        }
    }
    int pt_base = (int)frame[BSG_HDR_POINT_OFFSET];
    int pt_count = (int)frame[BSG_HDR_POINT_COUNT];
    if (pt_count > BSG_MAX_POINTS) pt_count = BSG_MAX_POINTS;
    if (pt_count > 0) {
        glBindBuffer(GL_ARRAY_BUFFER, r->point_vbo);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((size_t)pt_count * 5 * sizeof(float)), frame + pt_base, GL_DYNAMIC_DRAW);
        glUseProgram(r->prog_point);
        glUniformMatrix4fv(r->pt_view_proj, 1, GL_FALSE, frame + BSG_HDR_VIEW_PROJ);
        glUniform3f(r->pt_camera_pos, frame[8], frame[9], frame[10]);
        glUniform1f(r->pt_scale, (float)height / (2.0f * tanf(cam[10] * 0.5f)));
        glEnable(GL_BLEND);
        glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ZERO, GL_ONE);
        glEnable(GL_DEPTH_TEST);
        glDepthMask(GL_FALSE);
        glBindVertexArray(r->point_vao);
        glEnable(GL_PROGRAM_POINT_SIZE);
        glDrawArrays(GL_POINTS, 0, pt_count);
        glDisable(GL_PROGRAM_POINT_SIZE);
    }
    int ln_base = (int)frame[BSG_HDR_LINE_OFFSET];
    int ln_count = (int)frame[BSG_HDR_LINE_COUNT];
    if (ln_count > BSG_MAX_LINE_VERTS) ln_count = BSG_MAX_LINE_VERTS;
    if (ln_count > 0) {
        glBindBuffer(GL_ARRAY_BUFFER, r->line2_vbo);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((size_t)ln_count * 4 * sizeof(float)), frame + ln_base, GL_DYNAMIC_DRAW);
        glUseProgram(r->prog_line2);
        glUniformMatrix4fv(r->u_line.view_proj, 1, GL_FALSE, frame + BSG_HDR_VIEW_PROJ);
        glDisable(GL_BLEND);
        glEnable(GL_DEPTH_TEST);
        glDepthFunc(GL_LEQUAL);
        glDepthMask(GL_FALSE);
        glBindVertexArray(r->line2_vao);
        glDrawArrays(GL_LINES, 0, ln_count);
        glDepthMask(GL_TRUE);
        glDepthFunc(GL_LESS);
    }
}

static void run_post_gl(BsGlRenderer *r, const float *frame, int post_base, int post_count, int width, int height, GLuint final_fbo, GLuint input_tex) {
    glDisable(GL_DEPTH_TEST);
    glDepthMask(GL_FALSE);
    glDisable(GL_BLEND);
    glDisable(GL_CULL_FACE);
    glUseProgram(r->prog_post);
    glUniform1i(r->po_src, 0);
    glUniform1i(r->po_depth, 1);
    glActiveTexture(GL_TEXTURE1);
    glBindTexture(GL_TEXTURE_2D, r->post_depth[0]);
    r->bound_2d[1] = r->post_depth[0];
    glUniform2f(r->po_texel, 1.0f / (float)width, 1.0f / (float)height);
    glBindVertexArray(r->empty_vao);
    GLuint src = input_tex ? input_tex : r->post_tex[0];
    for (int i = 0; i < post_count; i++) {
        const float *pp = frame + post_base + i * BSG_FRAME_POST_WORDS;
        int last = (i == post_count - 1);
        GLuint dst = last ? final_fbo : r->post_fbo[1 - (i % 2)];
        glBindFramebuffer(GL_FRAMEBUFFER, dst);
        glViewport(0, 0, width, height);
        glActiveTexture(GL_TEXTURE0);
        glBindTexture(GL_TEXTURE_2D, src);
        r->bound_2d[0] = src;
        r->active_unit = 0;
        glUniform1i(r->po_op, (int)pp[0]);
        glUniform1i(r->po_mode, (int)pp[1]);
        glUniform4f(r->po_p0, pp[2], pp[3], pp[4], pp[5]);
        glUniform4f(r->po_p1, pp[6], pp[7], 1, 0);
        glDrawArrays(GL_TRIANGLES, 0, 3);
        if (!last) src = r->post_tex[1 - (i % 2)];
    }
    glDepthMask(GL_TRUE);
}

int bsg_renderer_render(BsGlRenderer *r, const struct bloodstone_World *world, const float *frame, int selection,
                        int width, int height) {
    if (width <= 0 || height <= 0) {
        return -1;
    }
    const float *sec = frame + BSG_HDR_SECTION_TABLE;
    int light_base = (int)sec[BSG_SEC_LIGHT_OFFSET];
    int light_count = (int)sec[BSG_SEC_LIGHT_COUNT];
    int mat_base = (int)sec[BSG_SEC_MATERIAL_OFFSET];
    int mat_count = (int)sec[BSG_SEC_MATERIAL_COUNT];
    int inst_base = (int)sec[BSG_SEC_INSTANCE_OFFSET];
    int inst_count = (int)sec[BSG_SEC_INSTANCE_COUNT];
    int shadow_base = (int)sec[BSG_SEC_SHADOW_OFFSET];
    int shadow_count = (int)sec[BSG_SEC_SHADOW_COUNT];
    int view_mode = (int)frame[BSG_HDR_VIEW_MODE];
    float time = frame[BSG_HDR_TIME];
    if (light_count < 0) light_count = 0;
    if (light_count > BSG_FRAME_MAX_LIGHTS) light_count = BSG_FRAME_MAX_LIGHTS;
    if (mat_count < 0) mat_count = 0;
    if (mat_count > BSG_FRAME_MAX_MATERIALS) mat_count = BSG_FRAME_MAX_MATERIALS;
    if (inst_count < 0) inst_count = 0;
    if (inst_count > BSG_FRAME_MAX_INSTANCES) inst_count = BSG_FRAME_MAX_INSTANCES;
    if (shadow_count < 0) shadow_count = 0;
    if (shadow_count > BSG_FRAME_MAX_SHADOWS) shadow_count = BSG_FRAME_MAX_SHADOWS;
    int opaque_count = (int)frame[BSG_HDR_OPAQUE_COUNT];
    if (opaque_count < 0) opaque_count = 0;
    if (opaque_count > inst_count) opaque_count = inst_count;
    int trans_count = (int)frame[92];
    if (trans_count < 0) trans_count = 0;
    if (opaque_count + trans_count > inst_count) trans_count = inst_count - opaque_count;
    int trans_end = opaque_count + trans_count;
    int has_trans = trans_count > 0 && view_mode == 0;
    int fog_mode = (int)frame[BSG_HDR_FOG];
    int bg_mode = (int)frame[BSG_HDR_BG_MODE];
    int env_active = (int)frame[BSG_HDR_ENV_MAP];

    sync_textures(r, world);
    sync_environment(r, world);
    sync_skin_morph(r, world);
    sync_batches(r, world, frame);
    int post_count = (int)frame[BSG_HDR_POST_COUNT];
    int post_base = (int)frame[BSG_HDR_POST_OFFSET];
    if (post_count < 0) post_count = 0;
    if (post_count > BSG_MAX_POST) post_count = BSG_MAX_POST;
    int post_active = post_count > 0 && view_mode == 0;
    int cam_rt = bs_api.camera_target(world, (int32_t)bs_api.camera_active(world));
    float rt_info[8];
    int rt_mode = 0, rt_format = 0, rt_samples = 1;
    if (cam_rt >= 0 && bs_api.rendertarget_info(world, cam_rt, rt_info, 8) == 0) {
        ensure_rt(r, cam_rt, rt_info);
        rt_mode = 1;
        rt_format = (int)rt_info[4];
        rt_samples = (int)rt_info[3];
    }
    if (post_active) ensure_post(r, width, height);
    int scene_w = rt_mode ? (int)rt_info[1] : width;
    int scene_h = rt_mode ? (int)rt_info[2] : height;
    if (has_trans) { ensure_post(r, scene_w, scene_h); ensure_scene_copy(r, scene_w, scene_h); }
    int linear_out = (post_active || (rt_mode && rt_format > 0) || has_trans) ? 1 : 0;
    GLuint env_cube = env_cube_for_frame(r, frame);
    float cam_info[20];
    memset(cam_info, 0, sizeof(cam_info));
    bs_api.camera_info(world, (int32_t)bs_api.camera_active(world), cam_info, 20);
    r->cam_fwd[0] = cam_info[14];
    r->cam_fwd[1] = cam_info[15];
    r->cam_fwd[2] = cam_info[16];

    float dir_dir[4 * 3], dir_col[4 * 3], dir_int[4];
    int dir_shadow[4];
    int dir_n = 0;
    float pt_pos[8 * 3], pt_col[8 * 3], pt_int[8], pt_range[8];
    int pt_shadow[8];
    int pt_n = 0;
    float sp_pos[8 * 3], sp_dir[8 * 3], sp_col[8 * 3], sp_int[8], sp_range[8], sp_inner[8], sp_outer[8];
    int sp_shadow[8];
    int sp_n = 0;
    float hm_sky[2 * 3], hm_ground[2 * 3], hm_int[2];
    int hm_n = 0;
    memset(dir_dir, 0, sizeof(dir_dir));
    memset(dir_col, 0, sizeof(dir_col));
    memset(dir_int, 0, sizeof(dir_int));
    memset(dir_shadow, 0, sizeof(dir_shadow));
    memset(pt_pos, 0, sizeof(pt_pos));
    memset(pt_col, 0, sizeof(pt_col));
    memset(pt_int, 0, sizeof(pt_int));
    memset(pt_range, 0, sizeof(pt_range));
    memset(pt_shadow, 0, sizeof(pt_shadow));
    memset(sp_pos, 0, sizeof(sp_pos));
    memset(sp_dir, 0, sizeof(sp_dir));
    memset(sp_col, 0, sizeof(sp_col));
    memset(sp_int, 0, sizeof(sp_int));
    memset(sp_range, 0, sizeof(sp_range));
    memset(sp_inner, 0, sizeof(sp_inner));
    memset(sp_outer, 0, sizeof(sp_outer));
    memset(sp_shadow, 0, sizeof(sp_shadow));
    memset(hm_sky, 0, sizeof(hm_sky));
    memset(hm_ground, 0, sizeof(hm_ground));
    memset(hm_int, 0, sizeof(hm_int));
    for (int i = 0; i < light_count; i++) {
        int off = light_base + i * BSG_FRAME_LIGHT_STRIDE;
        int kind = (int)frame[off + BSG_LIGHT_KIND];
        if (kind == BSG_LIGHT_KIND_DIR) {
            if (dir_n >= 4) continue;
            for (int k = 0; k < 3; k++) {
                dir_dir[dir_n * 3 + k] = frame[off + BSG_LIGHT_DIR + k];
                dir_col[dir_n * 3 + k] = frame[off + BSG_LIGHT_COLOR + k];
            }
            dir_int[dir_n] = frame[off + BSG_LIGHT_INTENSITY];
            dir_shadow[dir_n] = (int)frame[off + BSG_LIGHT_SHADOW_SLOT];
            dir_n++;
        } else if (kind == BSG_LIGHT_KIND_POINT) {
            if (pt_n >= 8) continue;
            for (int k = 0; k < 3; k++) {
                pt_pos[pt_n * 3 + k] = frame[off + BSG_LIGHT_POS + k];
                pt_col[pt_n * 3 + k] = frame[off + BSG_LIGHT_COLOR + k];
            }
            pt_int[pt_n] = frame[off + BSG_LIGHT_INTENSITY];
            pt_range[pt_n] = frame[off + BSG_LIGHT_RANGE];
            pt_shadow[pt_n] = (int)frame[off + BSG_LIGHT_SHADOW_SLOT];
            pt_n++;
        } else if (kind == BSG_LIGHT_KIND_SPOT) {
            if (sp_n >= 8) continue;
            for (int k = 0; k < 3; k++) {
                sp_pos[sp_n * 3 + k] = frame[off + BSG_LIGHT_POS + k];
                sp_dir[sp_n * 3 + k] = frame[off + BSG_LIGHT_DIR + k];
                sp_col[sp_n * 3 + k] = frame[off + BSG_LIGHT_COLOR + k];
            }
            sp_int[sp_n] = frame[off + BSG_LIGHT_INTENSITY];
            sp_range[sp_n] = frame[off + BSG_LIGHT_RANGE];
            sp_inner[sp_n] = frame[off + BSG_LIGHT_INNER_COS];
            sp_outer[sp_n] = frame[off + BSG_LIGHT_OUTER_COS];
            sp_shadow[sp_n] = (int)frame[off + BSG_LIGHT_SHADOW_SLOT];
            sp_n++;
        } else if (kind == BSG_LIGHT_KIND_HEMI) {
            if (hm_n >= 2) continue;
            for (int k = 0; k < 3; k++) {
                hm_ground[hm_n * 3 + k] = frame[off + BSG_LIGHT_DIR + k];
                hm_sky[hm_n * 3 + k] = frame[off + BSG_LIGHT_COLOR + k];
            }
            hm_int[hm_n] = frame[off + BSG_LIGHT_INTENSITY];
            hm_n++;
        }
    }

    float shadow_vp[BSG_FRAME_MAX_SHADOWS * BSG_SHADOW_FACES * 16];
    float shadow_texel[BSG_FRAME_MAX_SHADOWS * 4];
    float shadow_meta[BSG_FRAME_MAX_SHADOWS * 4];
    int shadow_type[BSG_FRAME_MAX_SHADOWS];
    memset(shadow_vp, 0, sizeof(shadow_vp));
    memset(shadow_texel, 0, sizeof(shadow_texel));
    memset(shadow_meta, 0, sizeof(shadow_meta));
    for (int s = 0; s < shadow_count; s++) {
        int soff = shadow_base + s * BSG_FRAME_SHADOW_STRIDE;
        shadow_texel[s * 4 + 0] = frame[soff + BSG_SHADOW_TEXEL_X];
        shadow_texel[s * 4 + 1] = frame[soff + BSG_SHADOW_TEXEL_Y];
        shadow_texel[s * 4 + 2] = frame[soff + BSG_SHADOW_NORMAL_BIAS];
        shadow_texel[s * 4 + 3] = frame[soff + BSG_SHADOW_DEPTH_BIAS];
        int stype = (int)frame[soff + BSG_SHADOW_TYPE];
        shadow_type[s] = stype;
        shadow_meta[s * 4 + 0] = (float)stype;
        shadow_meta[s * 4 + 1] = frame[soff + BSG_SHADOW_POS_X];
        shadow_meta[s * 4 + 2] = frame[soff + BSG_SHADOW_POS_Y];
        shadow_meta[s * 4 + 3] = frame[soff + BSG_SHADOW_POS_Z];
        int faces = stype == 1 ? BSG_SHADOW_FACES : (stype == 2 ? BSG_CSM_FACES : 1);
        for (int f = 0; f < faces; f++) {
            for (int k = 0; k < 16; k++) {
                shadow_vp[(s * BSG_SHADOW_FACES + f) * 16 + k] = frame[soff + BSG_SHADOW_VIEW_PROJ + f * 16 + k];
            }
        }
        bsg_ensure_shadow_slot(r, s, stype);
    }

    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_CULL_FACE);
    glDisable(GL_BLEND);

    if (shadow_count > 0) {
        float h0 = frame[87], h1 = frame[88], h2 = frame[89], h3 = frame[90];
        int hit = r->shadow_cache_valid && r->shadow_cache_shadow_count == shadow_count &&
            h0 == r->shadow_cache_h0 && h1 == r->shadow_cache_h1 &&
            h2 == r->shadow_cache_h2 && h3 == r->shadow_cache_h3;
        if (hit) {
            r->shadow_skips++;
        } else {
            r->shadow_passes++;
            for (int s = 0; s < shadow_count; s++) {
                int stype = shadow_type[s];
                int faces = stype == 1 ? BSG_SHADOW_FACES : (stype == 2 ? BSG_CSM_FACES : 1);
                int ssize = stype == 1 ? BSG_POINT_SHADOW_SIZE : BSG_SHADOW_SIZE;
                int is_vsm = stype == 3;
                ShadowUniforms *su = is_vsm ? &r->u_shadow_vsm : &r->u_shadow;
                GLuint sprog = is_vsm ? r->prog_shadow_vsm : r->prog_shadow;
                ShadowUniforms *sbu = is_vsm ? &r->u_shadow_vsm_batch : &r->u_shadow_batch;
                GLuint sbprog = is_vsm ? r->prog_shadow_vsm_batch : r->prog_shadow_batch;
                glBindFramebuffer(GL_FRAMEBUFFER, r->shadow_fbo[s]);
                glViewport(0, 0, ssize, ssize);
                glEnable(GL_DEPTH_TEST);
                glDepthFunc(GL_LESS);
                glDepthMask(GL_TRUE);
                glClearDepth(1.0);
                glEnable(GL_POLYGON_OFFSET_FILL);
                glPolygonOffset(1.5f, 2.0f);
                for (int f = 0; f < faces; f++) {
                if (is_vsm) {
                    glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, r->shadow_tex[s], 0, f);
                    glClearColor(1.0f, 1.0f, 0.0f, 1.0f);
                    glClear(GL_COLOR_BUFFER_BIT);
                } else {
                    glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, r->shadow_tex[s], 0, f);
                    glClear(GL_DEPTH_BUFFER_BIT);
                }
                glUseProgram(sprog);
                glUniformMatrix4fv(su->light_view_proj, 1, GL_FALSE, shadow_vp + (s * BSG_SHADOW_FACES + f) * 16);
                glUniform1i(su->albedo_map, 2);
                bind_2d(r, 2, r->white_tex);
                GLuint bound_vao = 0;
                int bound_mat = -1;
                for (int i = 0; i < inst_count; i++) {
                    int off = inst_base + i * BSG_FRAME_INSTANCE_STRIDE;
                    if (frame[off + BSG_INST_CAST_SHADOW] < 0.5f) {
                        continue;
                    }
                    int mesh = (int)frame[off + BSG_INST_MESH];
                    if (mesh < 0 || (uint32_t)mesh >= r->mesh_count || !r->meshes[mesh].vao) {
                        continue;
                    }
                    GLuint vao = skin_morph_vao(r, world, frame + off, mesh,
                                                su->skin, su->morph_count,
                                                su->morph_weights, su->palette,
                                                su->morph_tex);
                    if (bound_vao != vao) {
                        glBindVertexArray(vao);
                        bound_vao = vao;
                    }
                    int mat_idx = (int)frame[off + BSG_INST_MATERIAL];
                    if (mat_count > 0) {
                        if (mat_idx < 0 || mat_idx >= mat_count) mat_idx = 0;
                    } else {
                        mat_idx = -1;
                    }
                    if (bound_mat != mat_idx) {
                        int mask_on = 0;
                        float base_alpha = 1.0f;
                        float cutoff = 0.5f;
                        float uvt[4] = { 0.0f, 0.0f, 1.0f, 1.0f };
                        float uvr[4] = { 1.0f, 0.0f, 0.0f, 1.0f };
                        GLuint albedo = r->white_tex;
                        if (mat_idx >= 0) {
                            const float *M = frame + mat_base + mat_idx * BSG_FRAME_MATERIAL_STRIDE;
                            int flags = (int)M[BSG_MAT_FLAGS];
                            base_alpha = M[BSG_MAT_BASE_COLOR + 3];
                            cutoff = M[BSG_MAT_ALPHA_CUTOFF];
                            for (int k = 0; k < 4; k++) uvt[k] = M[BSG_MAT_UV_TRANSFORM + k];
                            for (int k = 0; k < 4; k++) uvr[k] = M[28 + k];
                            if ((flags & BSG_MAT_FLAG_ALPHA_MASK) != 0) {
                                mask_on = 1;
                                if ((flags & BSG_MAT_FLAG_MAP_ALBEDO) != 0) {
                                    albedo = map_tex(r, 1, (int)M[BSG_MAT_MAP_ALBEDO]);
                                }
                            }
                        }
                        glUniform1i(su->mask_enabled, mask_on);
                        glUniform1f(su->base_alpha, base_alpha);
                        glUniform1f(su->mat_cutoff, cutoff);
                        glUniform4f(su->uv_transform, uvt[0], uvt[1], uvt[2], uvt[3]);
                        glUniform4f(su->uv_rotation, uvr[0], uvr[1], uvr[2], uvr[3]);
                        bind_2d(r, 2, albedo);
                        bound_mat = mat_idx;
                    }
                    glUniformMatrix4fv(su->model, 1, GL_FALSE, frame + off + BSG_INST_MODEL);
                    glDrawElements(GL_TRIANGLES, (GLsizei)r->meshes[mesh].index_count, GL_UNSIGNED_INT,
                                   (const void *)0);
                }
                for (int bi = 0; bi < r->batch_count; bi++) {
                    if (!r->batch_cast[bi]) continue;
                    int bm = r->batch_mesh[bi];
                    if (bm < 0 || bm >= MAX_MESHES || !r->meshes[bm].vao) continue;
                    GLuint bvao = batch_vao(r, bm);
                    if (!bvao) continue;
                    int bmat = r->batch_mat[bi];
                    if (bmat < 0 || bmat >= mat_count) bmat = 0;
                    const float *BM = frame + mat_base + bmat * BSG_FRAME_MATERIAL_STRIDE;
                    int bflags = (int)BM[BSG_MAT_FLAGS];
                    glUseProgram(sbprog);
                    glUniform1i(sbu->mask_enabled, (bflags & 1) ? 1 : 0);
                    glUniform1f(sbu->base_alpha, BM[4]);
                    glUniform1f(sbu->mat_cutoff, BM[21]);
                    glUniform4f(sbu->uv_transform, BM[24], BM[25], BM[26], BM[27]);
                    glUniform4f(sbu->uv_rotation, BM[28], BM[29], BM[30], BM[31]);
                    glUniform1i(sbu->albedo_map, 2);
                    GLuint balbedo = r->white_tex;
                    if ((bflags & 1) && (bflags & 16)) {
                        int aid = (int)BM[16];
                        if (aid > 0 && aid < MAX_TEXTURES && r->tex[aid]) balbedo = r->tex[aid];
                    }
                    bind_2d(r, 2, balbedo);
                    glUniformMatrix4fv(sbu->light_view_proj, 1, GL_FALSE, shadow_vp + (s * BSG_SHADOW_FACES + f) * 16);
                    glBindVertexArray(bvao);
                    glDrawElementsInstanced(GL_TRIANGLES, (GLsizei)r->meshes[bm].index_count, GL_UNSIGNED_INT, (const void *)0, (GLsizei)r->batch_count_arr[bi]);
                }
                }
                if (is_vsm) {
                    float texel = 1.0f / (float)ssize;
                    glDisable(GL_DEPTH_TEST);
                    glUseProgram(r->prog_blur);
                    glBindVertexArray(r->empty_vao);
                    glBindFramebuffer(GL_FRAMEBUFFER, r->shadow_fbo_b[s]);
                    glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, r->shadow_tex_b[s], 0, 0);
                    glViewport(0, 0, ssize, ssize);
                    glActiveTexture(GL_TEXTURE0);
                    glBindTexture(GL_TEXTURE_2D_ARRAY, r->shadow_tex[s]);
                    glUniform1i(r->u_blur.moment_tex, 0);
                    glUniform1f(r->u_blur.layer, 0.0f);
                    glUniform2f(r->u_blur.texel, texel, texel);
                    glUniform2f(r->u_blur.dir, 1.0f, 0.0f);
                    glDrawArrays(GL_TRIANGLES, 0, 3);
                    glBindFramebuffer(GL_FRAMEBUFFER, r->shadow_fbo[s]);
                    glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, r->shadow_tex[s], 0, 0);
                    glBindTexture(GL_TEXTURE_2D_ARRAY, r->shadow_tex_b[s]);
                    glUniform2f(r->u_blur.dir, 0.0f, 1.0f);
                    glDrawArrays(GL_TRIANGLES, 0, 3);
                    glEnable(GL_DEPTH_TEST);
                }
                glDisable(GL_POLYGON_OFFSET_FILL);
            }
            r->shadow_cache_valid = 1;
            r->shadow_cache_h0 = frame[87];
            r->shadow_cache_h1 = frame[88];
            r->shadow_cache_h2 = frame[89];
            r->shadow_cache_h3 = frame[90];
            r->shadow_cache_shadow_count = shadow_count;
        }
    }

    glBindFramebuffer(GL_FRAMEBUFFER, rt_mode ? r->rt_fbo[cam_rt] : ((post_active || has_trans) ? r->post_fbo[0] : r->target_fbo));
    glViewport(0, 0, rt_mode ? (int)rt_info[1] : width, rt_mode ? (int)rt_info[2] : height);

    glDisable(GL_DEPTH_TEST);
    glDepthMask(GL_FALSE);
    glDisable(GL_BLEND);
    glDisable(GL_CULL_FACE);
    glUseProgram(r->prog_sky);
    {
        SkyUniforms *su = &r->u_sky;
        glUniform1i(su->bg_mode, bg_mode);
        glUniform1i(su->linear_out, linear_out);
        glUniform3f(su->bg_color, frame[BSG_HDR_BG_COLOR], frame[BSG_HDR_BG_COLOR + 1], frame[BSG_HDR_BG_COLOR + 2]);
        glUniform1i(su->env_map, 2);
        glUniform1i(su->fog_mode, fog_mode);
        glUniform3f(su->fog_color, frame[BSG_HDR_FOG_COLOR], frame[BSG_HDR_FOG_COLOR + 1], frame[BSG_HDR_FOG_COLOR + 2]);
        glUniform1f(su->fog_density, frame[BSG_HDR_FOG_DENSITY]);
        glUniform1f(su->fog_far, frame[BSG_HDR_FOG_FAR]);
        glUniform3f(su->cam_forward, cam_info[14], cam_info[15], cam_info[16]);
        glUniform1f(su->cam_fov, cam_info[10]);
        glUniform1f(su->cam_aspect, height > 0 ? (float)width / (float)height : 1.0f);
        glUniform1i(su->cam_kind, (int)cam_info[0]);
    }
    bind_cube(r, 2, env_cube);
    glBindVertexArray(r->empty_vao);
    glDrawArrays(GL_TRIANGLES, 0, 3);

    glDepthMask(GL_TRUE);
    glClearDepth(1.0);
    glClear(GL_DEPTH_BUFFER_BIT);
    glEnable(GL_DEPTH_TEST);
    glDepthFunc(GL_LESS);

    MainUniforms *u = &r->u_main;
    glUseProgram(r->prog_main);
    glUniform3f(u->camera_pos, frame[BSG_HDR_CAMERA_POS], frame[BSG_HDR_CAMERA_POS + 1], frame[BSG_HDR_CAMERA_POS + 2]);
    glUniform3f(u->ambient_sky, frame[BSG_HDR_AMBIENT_SKY], frame[BSG_HDR_AMBIENT_SKY + 1],
                frame[BSG_HDR_AMBIENT_SKY + 2]);
    glUniform3f(u->ambient_ground, frame[BSG_HDR_AMBIENT_GROUND], frame[BSG_HDR_AMBIENT_GROUND + 1],
                frame[BSG_HDR_AMBIENT_GROUND + 2]);
    glUniform1f(u->ambient_intensity, frame[BSG_HDR_AMBIENT_INTENSITY]);
    set_probe_uniforms_gl(u, frame);
    glUniform1i(u->shadow_count, shadow_count);
    glUniformMatrix4fv(u->shadow_vp, BSG_FRAME_MAX_SHADOWS * BSG_SHADOW_FACES, GL_FALSE, shadow_vp);
    glUniform4fv(u->shadow_texel, BSG_FRAME_MAX_SHADOWS, shadow_texel);
    glUniform4fv(u->shadow_meta, BSG_FRAME_MAX_SHADOWS, shadow_meta);
    bsg_upload_csm(r, u, frame);
    glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D_ARRAY, r->shadow_tex[0]);
    glUniform1i(u->shadow_map0, 0);
    glActiveTexture(GL_TEXTURE1);
    glBindTexture(GL_TEXTURE_2D_ARRAY, r->shadow_tex[1] ? r->shadow_tex[1] : r->shadow_tex[0]);
    glUniform1i(u->shadow_map1, 1);
    glActiveTexture(GL_TEXTURE11);
    glBindTexture(GL_TEXTURE_2D_ARRAY, r->shadow_tex[2] ? r->shadow_tex[2] : r->shadow_tex[0]);
    glUniform1i(u->shadow_map2, 11);
    glActiveTexture(GL_TEXTURE12);
    glBindTexture(GL_TEXTURE_2D_ARRAY, r->shadow_tex[3] ? r->shadow_tex[3] : r->shadow_tex[0]);
    glUniform1i(u->shadow_map3, 12);
    glActiveTexture(GL_TEXTURE13);
    glBindTexture(GL_TEXTURE_2D, r->white_tex);
    glUniform1i(u->scene_color, 13);
    glActiveTexture(GL_TEXTURE0);
    glUniform1i(u->dir_count, dir_n);
    if (dir_n > 0) {
        glUniform3fv(u->dir_direction, dir_n, dir_dir);
        glUniform3fv(u->dir_color, dir_n, dir_col);
        glUniform1fv(u->dir_intensity, dir_n, dir_int);
        glUniform1iv(u->dir_shadow, dir_n, dir_shadow);
    }
    glUniform1i(u->point_count, pt_n);
    if (pt_n > 0) {
        glUniform3fv(u->point_pos, pt_n, pt_pos);
        glUniform3fv(u->point_color, pt_n, pt_col);
        glUniform1fv(u->point_intensity, pt_n, pt_int);
        glUniform1fv(u->point_range, pt_n, pt_range);
        glUniform1iv(u->point_shadow, pt_n, pt_shadow);
    }
    glUniform1i(u->spot_count, sp_n);
    if (sp_n > 0) {
        glUniform3fv(u->spot_pos, sp_n, sp_pos);
        glUniform3fv(u->spot_dir, sp_n, sp_dir);
        glUniform3fv(u->spot_color, sp_n, sp_col);
        glUniform1fv(u->spot_intensity, sp_n, sp_int);
        glUniform1fv(u->spot_range, sp_n, sp_range);
        glUniform1fv(u->spot_inner, sp_n, sp_inner);
        glUniform1fv(u->spot_outer, sp_n, sp_outer);
        glUniform1iv(u->spot_shadow, sp_n, sp_shadow);
    }
    glUniform1i(u->hemi_count, hm_n);
    if (hm_n > 0) {
        glUniform3fv(u->hemi_sky, hm_n, hm_sky);
        glUniform3fv(u->hemi_ground, hm_n, hm_ground);
        glUniform1fv(u->hemi_intensity, hm_n, hm_int);
    }
    glUniform1i(u->view_mode, view_mode);
    glUniform1i(u->linear_out, linear_out);
    glUniform2f(u->resolution, (float)scene_w, (float)scene_h);
    glUniform1f(u->time, time);
    glUniformMatrix4fv(u->view_proj, 1, GL_FALSE, frame + BSG_HDR_VIEW_PROJ);
    glUniform1i(u->env_active, env_active);
    glUniform1i(u->env_map, 2);
    glUniform1i(u->brdf_lut, 3);
    glUniform1i(u->albedo_map, 4);
    glUniform1i(u->metal_rough_map, 5);
    glUniform1i(u->normal_map, 6);
    glUniform1i(u->occlusion_map, 7);
    glUniform1i(u->emissive_map, 8);
    glUniform1i(u->fog_mode, fog_mode);
    glUniform3f(u->fog_color, frame[BSG_HDR_FOG_COLOR], frame[BSG_HDR_FOG_COLOR + 1], frame[BSG_HDR_FOG_COLOR + 2]);
    glUniform1f(u->fog_density, frame[BSG_HDR_FOG_DENSITY]);
    glUniform1f(u->fog_near, frame[BSG_HDR_FOG_NEAR]);
    glUniform1f(u->fog_far, frame[BSG_HDR_FOG_FAR]);
    bind_cube(r, 2, env_cube);
    bind_2d(r, 3, r->brdf_tex);
    bind_2d(r, 4, r->white_tex);
    bind_2d(r, 5, r->white_tex);
    bind_2d(r, 6, r->white_tex);
    bind_2d(r, 7, r->white_tex);
    bind_2d(r, 8, r->white_tex);

    int state_blend = 0;
    int state_cull = 0;
    int state_depth = 1;
    for (int pass = 0; pass < 2; pass++) {
        if (pass == 1 && has_trans) {
            GLuint src_fbo = rt_mode ? r->rt_fbo[cam_rt] : r->post_fbo[0];
            glBindFramebuffer(GL_READ_FRAMEBUFFER, src_fbo);
            glBindFramebuffer(GL_DRAW_FRAMEBUFFER, r->scene_copy_fbo);
            glBlitFramebuffer(0, 0, scene_w, scene_h, 0, 0, scene_w, scene_h, GL_COLOR_BUFFER_BIT, GL_NEAREST);
            glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
            glBindFramebuffer(GL_FRAMEBUFFER, src_fbo);
            glViewport(0, 0, scene_w, scene_h);
            bind_2d(r, 13, r->scene_copy_tex);
            glUniform1i(u->scene_color, 13);
        }
        int from = pass == 0 ? 0 : opaque_count;
        int to = pass == 0 ? opaque_count : inst_count;
        GLuint bound_vao = 0;
        int bound_mat = -1;
        int flags = 0;
        for (int i = from; i < to; i++) {
            int off = inst_base + i * BSG_FRAME_INSTANCE_STRIDE;
            int mesh_idx = (int)frame[off + BSG_INST_MESH];
            if (mesh_idx < 0 || (uint32_t)mesh_idx >= r->mesh_count || !r->meshes[mesh_idx].vao) {
                continue;
            }
            GLuint vao = skin_morph_vao(r, world, frame + off, mesh_idx,
                                        u->skin, u->morph_count, u->morph_weights, u->palette, u->morph_tex);
            if (bound_vao != vao) {
                glBindVertexArray(vao);
                bound_vao = vao;
            }
            const float *model = frame + off + BSG_INST_MODEL;
            float normal[9];
            bsg_normal_from_model(model, normal);
            glUniformMatrix4fv(u->model, 1, GL_FALSE, model);
            glUniformMatrix3fv(u->normal_matrix, 1, GL_FALSE, normal);
            int mat_idx = (int)frame[off + BSG_INST_MATERIAL];
            if (mat_count > 0) {
                if (mat_idx < 0 || mat_idx >= mat_count) mat_idx = 0;
            } else {
                mat_idx = -1;
            }
            if (bound_mat != mat_idx) {
                float base_color[4] = { 1.0f, 1.0f, 1.0f, 1.0f };
                float metallic = 0.0f;
                float roughness = 0.5f;
                float emissive[3] = { 0.0f, 0.0f, 0.0f };
                float emissive_strength = 0.0f;
                float params[4] = { 0.0f, 0.0f, 0.0f, 0.0f };
                int mat_kind = 0;
                float cutoff = 0.5f;
                float normal_scale = 1.0f;
                float occlusion_strength = 1.0f;
                float uvt[4] = { 0.0f, 0.0f, 1.0f, 1.0f };
                float uvr[4] = { 1.0f, 0.0f, 0.0f, 1.0f };
                float cc = 0.0f, ccr = 0.0f, spec_int = 1.0f, ior_v = 1.5f;
                float spec_col[3] = {1,1,1}; float sh = 0, sh_r = 0; float sh_col[3] = {0,0,0};
                float aniso = 0, aniso_rot = 0;
                float irid = 0, irid_ior = 1, irid_thick = 0;
                float trans = 0, thick = 0, att_dist = 0, att_col[3] = {0,0,0}, disp = 0;
                int map_ids[5] = { 0, 0, 0, 0, 0 };
                flags = 0;
                if (mat_idx >= 0) {
                    const float *M = frame + mat_base + mat_idx * BSG_FRAME_MATERIAL_STRIDE;
                    mat_kind = (int)M[BSG_MAT_KIND];
                    for (int k = 0; k < 4; k++) base_color[k] = M[BSG_MAT_BASE_COLOR + k];
                    metallic = M[BSG_MAT_METALLIC];
                    roughness = M[BSG_MAT_ROUGHNESS];
                    for (int k = 0; k < 3; k++) emissive[k] = M[BSG_MAT_EMISSIVE + k];
                    emissive_strength = M[BSG_MAT_EMISSIVE_STRENGTH];
                    for (int k = 0; k < 4; k++) params[k] = M[BSG_MAT_PARAMS + k];
                    flags = (int)M[BSG_MAT_FLAGS];
                    for (int k = 0; k < 5; k++) map_ids[k] = (int)M[BSG_MAT_MAP_ALBEDO + k];
                    cutoff = M[BSG_MAT_ALPHA_CUTOFF];
                    normal_scale = M[BSG_MAT_NORMAL_SCALE];
                    occlusion_strength = M[BSG_MAT_OCCLUSION_STRENGTH];
                    for (int k = 0; k < 4; k++) uvt[k] = M[BSG_MAT_UV_TRANSFORM + k];
                    for (int k = 0; k < 4; k++) uvr[k] = M[28 + k];
                    cc = M[BSG_MAT_CLEARCOAT];
                    ccr = M[BSG_MAT_CLEARCOAT_ROUGHNESS];
                    ior_v = M[BSG_MAT_IOR];
                    spec_int = M[BSG_MAT_SPECULAR_INTENSITY];
                    for (int k = 0; k < 3; k++) spec_col[k] = M[BSG_MAT_SPECULAR_COLOR + k];
                    sh = M[BSG_MAT_SHEEN];
                    sh_r = M[BSG_MAT_SHEEN_ROUGHNESS];
                    for (int k = 0; k < 3; k++) sh_col[k] = M[BSG_MAT_SHEEN_COLOR + k];
                    aniso = M[BSG_MAT_ANISOTROPY];
                    aniso_rot = M[BSG_MAT_ANISOTROPY_ROTATION];
                    irid = M[BSG_MAT_IRIDESCENCE];
                    irid_ior = M[BSG_MAT_IRIDESCENCE_IOR];
                    irid_thick = M[BSG_MAT_IRIDESCENCE_THICKNESS];
                    trans = M[51]; thick = M[52]; att_dist = M[53]; disp = M[50];
                    for (int k = 0; k < 3; k++) att_col[k] = M[54 + k];
                }
                glUniform1i(u->mat_kind, mat_kind);
                glUniform1i(u->mat_flags, flags);
                glUniform4f(u->base_color, base_color[0], base_color[1], base_color[2], base_color[3]);
                glUniform1f(u->metallic, metallic);
                glUniform1f(u->roughness, roughness);
                glUniform3f(u->emissive, emissive[0], emissive[1], emissive[2]);
                glUniform1f(u->emissive_strength, emissive_strength);
                glUniform4f(u->params, params[0], params[1], params[2], params[3]);
                glUniform1f(u->alpha_cutoff, cutoff);
                glUniform1f(u->normal_scale, normal_scale);
                glUniform1f(u->occlusion_strength, occlusion_strength);
                glUniform4f(u->uv_transform, uvt[0], uvt[1], uvt[2], uvt[3]);
                glUniform4f(u->uv_rotation, uvr[0], uvr[1], uvr[2], uvr[3]);
                glUniform1f(u->clearcoat, cc);
                glUniform1f(u->clearcoat_roughness, ccr);
                glUniform1f(u->specular_intensity, spec_int);
                glUniform1f(u->ior, ior_v);
                glUniform3f(u->specular_color, spec_col[0], spec_col[1], spec_col[2]);
                glUniform1f(u->sheen, sh);
                glUniform1f(u->sheen_roughness, sh_r);
                glUniform3f(u->sheen_color, sh_col[0], sh_col[1], sh_col[2]);
                glUniform1f(u->anisotropy, aniso);
                glUniform1f(u->anisotropy_rotation, aniso_rot);
                glUniform1f(u->iridescence, irid);
                glUniform1f(u->iridescence_ior, irid_ior);
                glUniform1f(u->iridescence_thickness, irid_thick);
                glUniform1f(u->transmission, trans);
                glUniform1f(u->thickness, thick);
                glUniform1f(u->attenuation_distance, att_dist);
                glUniform3f(u->attenuation_color, att_col[0], att_col[1], att_col[2]);
                glUniform1f(u->dispersion, disp);
                bind_2d(r, 4, map_tex(r, (flags & BSG_MAT_FLAG_MAP_ALBEDO) != 0, map_ids[0]));
                bind_2d(r, 5, map_tex(r, (flags & BSG_MAT_FLAG_MAP_METAL_ROUGH) != 0, map_ids[1]));
                bind_2d(r, 6, map_tex(r, (flags & BSG_MAT_FLAG_MAP_NORMAL) != 0, map_ids[2]));
                bind_2d(r, 7, map_tex(r, (flags & BSG_MAT_FLAG_MAP_OCCLUSION) != 0, map_ids[3]));
                bind_2d(r, 8, map_tex(r, (flags & BSG_MAT_FLAG_MAP_EMISSIVE) != 0, map_ids[4]));
                bound_mat = mat_idx;
            }
            int want_blend = (flags & BSG_MAT_FLAG_ALPHA_BLEND) != 0 && (flags & BSG_MAT_FLAG_ALPHA_MASK) == 0;
            if (want_blend != state_blend) {
                if (want_blend) {
                    glEnable(GL_BLEND);
                    glBlendFuncSeparate(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA, GL_ZERO, GL_ONE);
                } else {
                    glDisable(GL_BLEND);
                }
                state_blend = want_blend;
            }
            int want_depth = !want_blend;
            if (want_depth != state_depth) {
                glDepthMask(want_depth ? GL_TRUE : GL_FALSE);
                state_depth = want_depth;
            }
            int want_cull = (flags & BSG_MAT_FLAG_CULL_BACK) != 0;
            if (want_cull != state_cull) {
                if (want_cull) {
                    glEnable(GL_CULL_FACE);
                    glCullFace(GL_BACK);
                    glFrontFace(GL_CCW);
                } else {
                    glDisable(GL_CULL_FACE);
                }
                state_cull = want_cull;
            }
            glDrawElements(GL_TRIANGLES, (GLsizei)r->meshes[mesh_idx].index_count, GL_UNSIGNED_INT, (const void *)0);
        }
    }
    draw_batches_gl(r, frame, mat_base, mat_count, width, height, linear_out);
    draw_sprites_points_lines_gl(r, world, frame, width, height);
    glDisable(GL_BLEND);
    glDisable(GL_CULL_FACE);
    glDepthMask(GL_TRUE);

    if (selection >= 0) {
        float lines[24 * 3];
        if (build_selection_lines(world, selection, lines)) {
            glUseProgram(r->prog_line);
            glUniformMatrix4fv(r->u_line.view_proj, 1, GL_FALSE, frame + BSG_HDR_VIEW_PROJ);
            glUniform3f(r->u_line.color, SELECTION_COLOR[0], SELECTION_COLOR[1], SELECTION_COLOR[2]);
            glBindBuffer(GL_ARRAY_BUFFER, r->line_vbo);
            glBufferSubData(GL_ARRAY_BUFFER, 0, (GLsizeiptr)sizeof(lines), lines);
            glBindVertexArray(r->line_vao);
            glEnable(GL_DEPTH_TEST);
            glDepthFunc(GL_LEQUAL);
            glDepthMask(GL_FALSE);
            glDrawArrays(GL_LINES, 0, 24);
            glDepthMask(GL_TRUE);
            glDepthFunc(GL_LESS);
        }
    }

    if (rt_mode) {
        if (rt_samples > 1) {
            glBindFramebuffer(GL_READ_FRAMEBUFFER, r->rt_fbo[cam_rt]);
            glBindFramebuffer(GL_DRAW_FRAMEBUFFER, r->rt_resolve_fbo[cam_rt]);
            glBlitFramebuffer(0, 0, (int)rt_info[1], (int)rt_info[2], 0, 0, (int)rt_info[1], (int)rt_info[2], GL_COLOR_BUFFER_BIT, GL_NEAREST);
            glBindFramebuffer(GL_READ_FRAMEBUFFER, 0);
            glBindFramebuffer(GL_DRAW_FRAMEBUFFER, 0);
        }
        if (post_active) {
            run_post_gl(r, frame, post_base, post_count, width, height, r->target_fbo, r->rt_tex[cam_rt]);
        } else if (has_trans) {
            present_linear_gl(r, r->rt_tex[cam_rt], width, height, r->target_fbo);
        } else {
            present_rt(r, cam_rt, rt_info, width, height, r->target_fbo);
        }
    } else if (post_active) {
        run_post_gl(r, frame, post_base, post_count, width, height, r->target_fbo, 0);
    } else if (has_trans) {
        present_linear_gl(r, r->post_tex[0], width, height, r->target_fbo);
    }
    glBindVertexArray(0);
    return 0;
}
