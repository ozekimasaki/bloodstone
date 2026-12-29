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

static const char *const SHADER_FILES[8] = {
    "fullscreen.vert.glsl",
    "sky.frag.glsl",
    "shadow.vert.glsl",
    "shadow.frag.glsl",
    "main.vert.glsl",
    "main.frag.glsl",
    "line.vert.glsl",
    "line.frag.glsl",
};

enum {
    MAX_MESHES = 32,
    MAX_VERTICES = 32768,
    MAX_INDICES = 131072,
};

static const float SELECTION_COLOR[3] = { 0.30f, 0.90f, 1.00f };
static const float SELECTION_MARGIN = 0.04f;

typedef struct {
    GLint model;
    GLint light_view_proj;
} ShadowUniforms;

typedef struct {
    GLint model;
    GLint normal_matrix;
    GLint view_proj;
    GLint camera_pos;
    GLint ambient_sky;
    GLint ambient_ground;
    GLint ambient_intensity;
    GLint shadow_view_proj;
    GLint shadow_map;
    GLint shadow_texel;
    GLint shadow_normal_bias;
    GLint shadow_depth_bias;
    GLint shadow_light;
    GLint dir_shadow;
    GLint has_dir;
    GLint dir_direction;
    GLint dir_color;
    GLint dir_intensity;
    GLint point_count;
    GLint point_pos;
    GLint point_color;
    GLint point_intensity;
    GLint point_range;
    GLint view_mode;
    GLint mat_kind;
    GLint base_color;
    GLint metallic;
    GLint roughness;
    GLint emissive;
    GLint emissive_strength;
    GLint params;
    GLint time;
} MainUniforms;

typedef struct {
    GLint view_proj;
    GLint color;
} LineUniforms;

typedef struct {
    GLuint vao;
    GLuint vbo;
    GLuint ibo;
    uint32_t index_count;
} BsgMesh;

struct BsGlRenderer {
    GLuint prog_sky;
    GLuint prog_shadow;
    GLuint prog_main;
    GLuint prog_line;
    ShadowUniforms u_shadow;
    MainUniforms u_main;
    LineUniforms u_line;

    GLuint empty_vao;
    GLuint line_vao;
    GLuint line_vbo;

    GLuint shadow_tex;
    GLuint shadow_fbo;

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

    int shadow_cache_valid;
    int shadow_cache_index;
    uint32_t shadow_cache_scene_revision;
    uint32_t shadow_cache_mesh_revision;
    int shadow_cache_instance_count;
    float shadow_cache_vp[16];
    int shadow_cache_mesh[BSG_FRAME_MAX_INSTANCES];
    float shadow_cache_models[BSG_FRAME_MAX_INSTANCES * 16];
    unsigned long long shadow_passes;
    unsigned long long shadow_skips;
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

int bsg_renderer_create(BsGlRenderer **out, int *err_code, char *err, size_t err_cap) {
    BsGlRenderer *r = (BsGlRenderer *)calloc(1, sizeof(BsGlRenderer));
    if (!r) {
        *err_code = BSG_ERR_GL;
        snprintf(err, err_cap, "Could not allocate memory for the renderer");
        return -1;
    }
    r->vertex_stage = (uint8_t *)malloc((size_t)MAX_VERTICES * 32u);
    r->index_stage = (uint32_t *)malloc((size_t)MAX_INDICES * sizeof(uint32_t));
    if (!r->vertex_stage || !r->index_stage) {
        *err_code = BSG_ERR_GL;
        snprintf(err, err_cap, "Could not allocate the staging buffers");
        free(r->vertex_stage);
        free(r->index_stage);
        free(r);
        return -1;
    }

    char dir[1200];
    if (bsg_find_shader_dir(dir, sizeof(dir), err, err_cap) != 0) {
        *err_code = BSG_ERR_SHADER;
        bsg_renderer_destroy(r);
        return -1;
    }

    static const char *const attrib_shadow[1] = { "a_position" };
    static const char *const attrib_main[3] = { "a_position", "a_normal", "a_uv" };
    static const char *const attrib_line[1] = { "a_position" };
    if (load_program(dir, SHADER_FILES[0], SHADER_FILES[1], NULL, 0, "Sky", &r->prog_sky, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[2], SHADER_FILES[3], attrib_shadow, 1, "Shadow", &r->prog_shadow, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[4], SHADER_FILES[5], attrib_main, 3, "Main", &r->prog_main, err, err_cap) != 0 ||
        load_program(dir, SHADER_FILES[6], SHADER_FILES[7], attrib_line, 1, "Lines", &r->prog_line, err, err_cap) != 0) {
        *err_code = BSG_ERR_SHADER;
        bsg_renderer_destroy(r);
        return -1;
    }

    r->u_shadow.model = uloc(r->prog_shadow, "u_model");
    r->u_shadow.light_view_proj = uloc(r->prog_shadow, "u_light_view_proj");

    MainUniforms *m = &r->u_main;
    m->model = uloc(r->prog_main, "u_model");
    m->normal_matrix = uloc(r->prog_main, "u_normal_matrix");
    m->view_proj = uloc(r->prog_main, "u_view_proj");
    m->camera_pos = uloc(r->prog_main, "u_camera_pos");
    m->ambient_sky = uloc(r->prog_main, "u_ambient_sky");
    m->ambient_ground = uloc(r->prog_main, "u_ambient_ground");
    m->ambient_intensity = uloc(r->prog_main, "u_ambient_intensity");
    m->shadow_view_proj = uloc(r->prog_main, "u_shadow_view_proj");
    m->shadow_map = uloc(r->prog_main, "u_shadow_map");
    m->shadow_texel = uloc(r->prog_main, "u_shadow_texel");
    m->shadow_normal_bias = uloc(r->prog_main, "u_shadow_normal_bias");
    m->shadow_depth_bias = uloc(r->prog_main, "u_shadow_depth_bias");
    m->shadow_light = uloc(r->prog_main, "u_shadow_light");
    m->dir_shadow = uloc(r->prog_main, "u_dir_shadow");
    m->has_dir = uloc(r->prog_main, "u_has_dir");
    m->dir_direction = uloc(r->prog_main, "u_dir_direction");
    m->dir_color = uloc(r->prog_main, "u_dir_color");
    m->dir_intensity = uloc(r->prog_main, "u_dir_intensity");
    m->point_count = uloc(r->prog_main, "u_point_count");
    m->point_pos = uloc(r->prog_main, "u_point_pos");
    m->point_color = uloc(r->prog_main, "u_point_color");
    m->point_intensity = uloc(r->prog_main, "u_point_intensity");
    m->point_range = uloc(r->prog_main, "u_point_range");
    m->view_mode = uloc(r->prog_main, "u_view_mode");
    m->mat_kind = uloc(r->prog_main, "u_mat_kind");
    m->base_color = uloc(r->prog_main, "u_base_color");
    m->metallic = uloc(r->prog_main, "u_metallic");
    m->roughness = uloc(r->prog_main, "u_roughness");
    m->emissive = uloc(r->prog_main, "u_emissive");
    m->emissive_strength = uloc(r->prog_main, "u_emissive_strength");
    m->params = uloc(r->prog_main, "u_params");
    m->time = uloc(r->prog_main, "u_time");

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

    glGenTextures(1, &r->shadow_tex);
    glBindTexture(GL_TEXTURE_2D, r->shadow_tex);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_DEPTH_COMPONENT24, BSG_SHADOW_SIZE, BSG_SHADOW_SIZE, 0,
                 GL_DEPTH_COMPONENT, GL_UNSIGNED_INT, NULL);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_COMPARE_MODE, GL_NONE);
    glGenFramebuffers(1, &r->shadow_fbo);
    glBindFramebuffer(GL_FRAMEBUFFER, r->shadow_fbo);
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, r->shadow_tex, 0);
    {
        const GLenum none_attachments[1] = { GL_NONE };
        glDrawBuffers(1, none_attachments);
    }
    glReadBuffer(GL_NONE);
    GLenum status = glCheckFramebufferStatus(GL_FRAMEBUFFER);
    glBindFramebuffer(GL_FRAMEBUFFER, 0);
    if (status != GL_FRAMEBUFFER_COMPLETE) {
        *err_code = BSG_ERR_GL;
        snprintf(err, err_cap, "Could not create the shadow framebuffer (0x%x)", (unsigned)status);
        bsg_renderer_destroy(r);
        return -1;
    }

    r->meshes_valid = 0;
    r->mesh_revision = 0;
    r->mesh_count = 0;
    r->shadow_cache_valid = 0;
    r->shadow_passes = 0;
    r->shadow_skips = 0;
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
    if (r->shadow_tex) {
        glDeleteTextures(1, &r->shadow_tex);
    }
    if (r->shadow_fbo) {
        glDeleteFramebuffers(1, &r->shadow_fbo);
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
    free(r->vertex_stage);
    free(r->index_stage);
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
        r->meshes[i].vao = 0;
        r->meshes[i].vbo = 0;
        r->meshes[i].ibo = 0;
        r->meshes[i].index_count = 0;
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
        if (bs_api.mesh_read(world, (int32_t)i, r->vertex_stage, (size_t)vertex_count * 32u, r->index_stage,
                             index_count) != 0) {
            continue;
        }
        GLuint vbo = 0;
        GLuint ibo = 0;
        GLuint vao = 0;
        glGenBuffers(1, &vbo);
        glBindBuffer(GL_ARRAY_BUFFER, vbo);
        glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)((size_t)vertex_count * 32u), r->vertex_stage, GL_STATIC_DRAW);
        glGenBuffers(1, &ibo);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo);
        glBufferData(GL_ELEMENT_ARRAY_BUFFER, (GLsizeiptr)((size_t)index_count * sizeof(uint32_t)), r->index_stage,
                     GL_STATIC_DRAW);
        glGenVertexArrays(1, &vao);
        glBindVertexArray(vao);
        glBindBuffer(GL_ELEMENT_ARRAY_BUFFER, ibo);
        glBindBuffer(GL_ARRAY_BUFFER, vbo);
        glEnableVertexAttribArray(0);
        glVertexAttribPointer(0, 3, GL_FLOAT, GL_FALSE, 32, (const void *)0);
        glEnableVertexAttribArray(1);
        glVertexAttribPointer(1, 3, GL_FLOAT, GL_FALSE, 32, (const void *)12);
        glEnableVertexAttribArray(2);
        glVertexAttribPointer(2, 2, GL_FLOAT, GL_FALSE, 32, (const void *)24);
        glBindVertexArray(0);
        r->meshes[i].vao = vao;
        r->meshes[i].vbo = vbo;
        r->meshes[i].ibo = ibo;
        r->meshes[i].index_count = index_count;
    }
    r->mesh_count = count;
}

// web/gl.js の _buildSelectionLines と同じ AABB 線分（24 頂点）を作る。
static int build_selection_lines(const struct bloodstone_World *world, int selection, float *out) {
    float e[40];
    if (bs_api.entity_read(world, selection, e, 40) != 0) {
        return 0;
    }
    if (e[0] < 0.5f) {
        return 0;
    }
    float info[8];
    if (bs_api.mesh_info(world, (int32_t)e[1], info, 8) != 0) {
        return 0;
    }
    float model[16];
    bsg_model_from_trs(e + 8, e + 11, e + 15, model);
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

int bsg_renderer_render(BsGlRenderer *r, const struct bloodstone_World *world, const float *frame, int selection,
                        int width, int height) {
    if (width <= 0 || height <= 0) {
        return -1;
    }
    int instance_count = (int)frame[BSG_HDR_INSTANCE_COUNT];
    int light_count = (int)frame[BSG_HDR_LIGHT_COUNT];
    int shadow_index = (int)frame[BSG_HDR_SHADOW_LIGHT_INDEX];
    int view_mode = (int)frame[BSG_HDR_VIEW_MODE];
    float time = frame[BSG_HDR_TIME];
    if (instance_count < 0) instance_count = 0;
    if (instance_count > BSG_FRAME_MAX_INSTANCES) instance_count = BSG_FRAME_MAX_INSTANCES;
    if (light_count < 0) light_count = 0;
    if (light_count > BSG_FRAME_MAX_LIGHTS) light_count = BSG_FRAME_MAX_LIGHTS;

    int dir_index = -1;
    int point_count = 0;
    int point_off[8];
    for (int i = 0; i < light_count; i++) {
        int off = BSG_FRAME_LIGHT_OFFSET + i * BSG_FRAME_LIGHT_STRIDE;
        int kind = (int)frame[off + BSG_LIGHT_KIND];
        if (kind == 0 && dir_index < 0) {
            dir_index = i;
        } else if (kind == 1 && point_count < 8) {
            point_off[point_count++] = off;
        }
    }
    int has_dir = dir_index >= 0;
    int dir_off = BSG_FRAME_LIGHT_OFFSET + dir_index * BSG_FRAME_LIGHT_STRIDE;
    int dir_shadow = (has_dir && shadow_index >= 0 && shadow_index == dir_index) ? 1 : 0;

    glDisable(GL_SCISSOR_TEST);
    glDisable(GL_CULL_FACE);
    glDisable(GL_BLEND);

    int shadow_hit = 0;
    if (shadow_index >= 0) {
        uint32_t scene_rev = bs_api.scene_revision(world);
        uint32_t mesh_rev = bs_api.mesh_revision(world);
        int hit = r->shadow_cache_valid && r->shadow_cache_index == shadow_index &&
                  r->shadow_cache_scene_revision == scene_rev && r->shadow_cache_mesh_revision == mesh_rev &&
                  r->shadow_cache_instance_count == instance_count;
        if (hit) {
            for (int k = 0; k < 16; k++) {
                if (frame[BSG_HDR_SHADOW_VIEW_PROJ + k] != r->shadow_cache_vp[k]) {
                    hit = 0;
                    break;
                }
            }
        }
        if (hit) {
            for (int i = 0; i < instance_count; i++) {
                int off = BSG_FRAME_INSTANCE_OFFSET + i * BSG_FRAME_INSTANCE_STRIDE;
                if ((int)frame[off + BSG_INST_MESH] != r->shadow_cache_mesh[i]) {
                    hit = 0;
                    break;
                }
                for (int j = 0; j < 16; j++) {
                    if (frame[off + j] != r->shadow_cache_models[i * 16 + j]) {
                        hit = 0;
                        break;
                    }
                }
                if (!hit) {
                    break;
                }
            }
        }
        if (hit) {
            shadow_hit = 1;
            r->shadow_skips++;
        } else {
            r->shadow_passes++;
            r->shadow_cache_valid = 1;
            r->shadow_cache_index = shadow_index;
            r->shadow_cache_scene_revision = scene_rev;
            r->shadow_cache_mesh_revision = mesh_rev;
            r->shadow_cache_instance_count = instance_count;
            for (int k = 0; k < 16; k++) {
                r->shadow_cache_vp[k] = frame[BSG_HDR_SHADOW_VIEW_PROJ + k];
            }
            for (int i = 0; i < instance_count; i++) {
                int off = BSG_FRAME_INSTANCE_OFFSET + i * BSG_FRAME_INSTANCE_STRIDE;
                r->shadow_cache_mesh[i] = (int)frame[off + BSG_INST_MESH];
                for (int j = 0; j < 16; j++) {
                    r->shadow_cache_models[i * 16 + j] = frame[off + j];
                }
            }
        }
    }

    if (shadow_index >= 0 && !shadow_hit) {
        glBindFramebuffer(GL_FRAMEBUFFER, r->shadow_fbo);
        glViewport(0, 0, BSG_SHADOW_SIZE, BSG_SHADOW_SIZE);
        glEnable(GL_DEPTH_TEST);
        glDepthFunc(GL_LESS);
        glDepthMask(GL_TRUE);
        glClearDepth(1.0);
        glClear(GL_DEPTH_BUFFER_BIT);
        glEnable(GL_POLYGON_OFFSET_FILL);
        glPolygonOffset(1.5f, 2.0f);
        glUseProgram(r->prog_shadow);
        glUniformMatrix4fv(r->u_shadow.light_view_proj, 1, GL_FALSE, frame + BSG_HDR_SHADOW_VIEW_PROJ);
        uint32_t slots = bs_api.entity_count(world);
        int bound_mesh = -1;
        for (uint32_t i = 0; i < slots; i++) {
            float e[40];
            if (bs_api.entity_read(world, (int32_t)i, e, 40) != 0) {
                continue;
            }
            if (e[0] < 0.5f || e[3] < 0.5f || e[4] < 0.5f) {
                continue;
            }
            int mesh = (int)e[1];
            if (mesh < 0 || (uint32_t)mesh >= r->mesh_count || !r->meshes[mesh].vao) {
                continue;
            }
            if (bound_mesh != mesh) {
                glBindVertexArray(r->meshes[mesh].vao);
                bound_mesh = mesh;
            }
            float model[16];
            bsg_model_from_trs(e + 8, e + 11, e + 15, model);
            glUniformMatrix4fv(r->u_shadow.model, 1, GL_FALSE, model);
            glDrawElements(GL_TRIANGLES, (GLsizei)r->meshes[mesh].index_count, GL_UNSIGNED_INT, (const void *)0);
        }
        glDisable(GL_POLYGON_OFFSET_FILL);
    }

    glBindFramebuffer(GL_FRAMEBUFFER, r->target_fbo);
    glViewport(0, 0, width, height);

    glDisable(GL_DEPTH_TEST);
    glDepthMask(GL_FALSE);
    glUseProgram(r->prog_sky);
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
    glUniformMatrix4fv(u->shadow_view_proj, 1, GL_FALSE, frame + BSG_HDR_SHADOW_VIEW_PROJ);
    glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, r->shadow_tex);
    glUniform1i(u->shadow_map, 0);
    glUniform2f(u->shadow_texel, frame[BSG_HDR_SHADOW_TEXEL_X], frame[BSG_HDR_SHADOW_TEXEL_Y]);
    glUniform1f(u->shadow_normal_bias, frame[BSG_HDR_SHADOW_NORMAL_BIAS]);
    glUniform1f(u->shadow_depth_bias, frame[BSG_HDR_SHADOW_DEPTH_BIAS]);
    glUniform1i(u->shadow_light, shadow_index);
    glUniform1i(u->dir_shadow, dir_shadow);
    glUniform1i(u->has_dir, has_dir ? 1 : 0);
    if (has_dir) {
        glUniform3f(u->dir_direction, frame[dir_off + BSG_LIGHT_VEC], frame[dir_off + BSG_LIGHT_VEC + 1],
                    frame[dir_off + BSG_LIGHT_VEC + 2]);
        glUniform3f(u->dir_color, frame[dir_off + BSG_LIGHT_COLOR], frame[dir_off + BSG_LIGHT_COLOR + 1],
                    frame[dir_off + BSG_LIGHT_COLOR + 2]);
        glUniform1f(u->dir_intensity, frame[dir_off + BSG_LIGHT_INTENSITY]);
    }
    glUniform1i(u->point_count, point_count);
    if (point_count > 0) {
        float pos_arr[24];
        float color_arr[24];
        float intensity_arr[8];
        float range_arr[8];
        for (int i = 0; i < point_count; i++) {
            int off = point_off[i];
            pos_arr[i * 3] = frame[off + BSG_LIGHT_VEC];
            pos_arr[i * 3 + 1] = frame[off + BSG_LIGHT_VEC + 1];
            pos_arr[i * 3 + 2] = frame[off + BSG_LIGHT_VEC + 2];
            color_arr[i * 3] = frame[off + BSG_LIGHT_COLOR];
            color_arr[i * 3 + 1] = frame[off + BSG_LIGHT_COLOR + 1];
            color_arr[i * 3 + 2] = frame[off + BSG_LIGHT_COLOR + 2];
            intensity_arr[i] = frame[off + BSG_LIGHT_INTENSITY];
            range_arr[i] = frame[off + BSG_LIGHT_RANGE];
        }
        glUniform3fv(u->point_pos, point_count, pos_arr);
        glUniform3fv(u->point_color, point_count, color_arr);
        glUniform1fv(u->point_intensity, point_count, intensity_arr);
        glUniform1fv(u->point_range, point_count, range_arr);
    }
    glUniform1i(u->view_mode, view_mode);
    glUniform1f(u->time, time);
    glUniformMatrix4fv(u->view_proj, 1, GL_FALSE, frame + BSG_HDR_VIEW_PROJ);

    int bound_mesh = -1;
    for (int i = 0; i < instance_count; i++) {
        int off = BSG_FRAME_INSTANCE_OFFSET + i * BSG_FRAME_INSTANCE_STRIDE;
        int mesh_idx = (int)frame[off + BSG_INST_MESH];
        if (mesh_idx < 0 || (uint32_t)mesh_idx >= r->mesh_count || !r->meshes[mesh_idx].vao) {
            continue;
        }
        if (bound_mesh != mesh_idx) {
            glBindVertexArray(r->meshes[mesh_idx].vao);
            bound_mesh = mesh_idx;
        }
        const float *model = frame + off + BSG_INST_MODEL;
        float normal[9];
        bsg_normal_from_model(model, normal);
        glUniformMatrix4fv(u->model, 1, GL_FALSE, model);
        glUniformMatrix3fv(u->normal_matrix, 1, GL_FALSE, normal);
        glUniform4f(u->base_color, frame[off + BSG_INST_BASE_COLOR], frame[off + BSG_INST_BASE_COLOR + 1],
                    frame[off + BSG_INST_BASE_COLOR + 2], frame[off + BSG_INST_BASE_COLOR + 3]);
        glUniform1f(u->metallic, frame[off + BSG_INST_METALLIC]);
        glUniform1f(u->roughness, frame[off + BSG_INST_ROUGHNESS]);
        glUniform3f(u->emissive, frame[off + BSG_INST_EMISSIVE], frame[off + BSG_INST_EMISSIVE + 1],
                    frame[off + BSG_INST_EMISSIVE + 2]);
        glUniform1f(u->emissive_strength, frame[off + BSG_INST_EMISSIVE_STRENGTH]);
        glUniform1i(u->mat_kind, (int)frame[off + BSG_INST_MAT_KIND]);
        glUniform4f(u->params, frame[off + BSG_INST_PARAMS], frame[off + BSG_INST_PARAMS + 1],
                    frame[off + BSG_INST_PARAMS + 2], frame[off + BSG_INST_PARAMS + 3]);
        glDrawElements(GL_TRIANGLES, (GLsizei)r->meshes[mesh_idx].index_count, GL_UNSIGNED_INT, (const void *)0);
    }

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

    glBindVertexArray(0);
    return 0;
}
