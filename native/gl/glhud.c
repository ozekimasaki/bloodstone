#include "glhud.h"
#include "glfuncs.h"
#include "glplatform.h"

#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <stdint.h>

#define STB_TRUETYPE_IMPLEMENTATION
#include "vendor/stb_truetype.h"

#define ATLAS_SIZE 2048
#define MAX_FONTS 6
#define FONT_PX 15.0f
#define MAX_GLYPHS 4096
#define GLYPH_SLOTS 8192
#define MAX_VERTS 32768
#define BAR_H 44
#define BTN_H 26
#define BTN_Y 9
#define PAD_X 10
#define BTN_PAD 10
#define BTN_GAP 6

typedef struct {
    unsigned char *data;
    stbtt_fontinfo info;
    float scale;
    float ascent;
    float descent;
    int active;
} BsgFont;

typedef struct {
    int codepoint;
    int font;
    int w;
    int h;
    int xoff;
    int yoff;
    float advance;
    float u0;
    float v0;
    float u1;
    float v1;
} BsgGlyph;

typedef struct {
    float x;
    float y;
    int w;
    int h;
} BsgRect;

typedef struct {
    float x, y, u, v;
    float r, g, b, a;
} BsgVert;

struct BsGlHud {
    BsgFont fonts[MAX_FONTS];
    int font_count;
    float ascent;
    float descent;

    BsgGlyph glyphs[MAX_GLYPHS];
    int glyph_slots[GLYPH_SLOTS];
    int glyph_count;
    int atlas_x;
    int atlas_y;
    int row_h;

    unsigned char *zero;
    BsgVert *verts;
    int vert_count;

    GLuint atlas_tex;
    GLuint prog;
    GLint u_atlas;
    GLuint vao;
    GLuint vbo;

    BsgRect btn_rects[BSG_HUD_BTN_COUNT];
    int btn_valid;
};

static const unsigned char white4[16] = {255, 255, 255, 255, 255, 255, 255, 255,
                                         255, 255, 255, 255, 255, 255, 255, 255};

static void hex_rgb(unsigned v, float out[3]) {
    out[0] = (float)((v >> 16) & 255) / 255.0f;
    out[1] = (float)((v >> 8) & 255) / 255.0f;
    out[2] = (float)(v & 255) / 255.0f;
}

static int utf8_next(const unsigned char **pp) {
    const unsigned char *p = *pp;
    int cp;
    if (p[0] < 0x80) {
        cp = p[0];
        *pp = p + 1;
    } else if ((p[0] & 0xE0) == 0xC0 && p[1]) {
        cp = ((p[0] & 0x1F) << 6) | (p[1] & 0x3F);
        *pp = p + 2;
    } else if ((p[0] & 0xF0) == 0xE0 && p[1] && p[2]) {
        cp = ((p[0] & 0x0F) << 12) | ((p[1] & 0x3F) << 6) | (p[2] & 0x3F);
        *pp = p + 3;
    } else if ((p[0] & 0xF8) == 0xF0 && p[1] && p[2] && p[3]) {
        cp = ((p[0] & 0x07) << 18) | ((p[1] & 0x3F) << 12) | ((p[2] & 0x3F) << 6) | (p[3] & 0x3F);
        *pp = p + 4;
    } else {
        cp = 0xFFFD;
        *pp = p + 1;
    }
    return cp;
}

static void atlas_reset(BsGlHud *h) {
    glBindTexture(GL_TEXTURE_2D, h->atlas_tex);
    glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
    glTexImage2D(GL_TEXTURE_2D, 0, GL_R8, ATLAS_SIZE, ATLAS_SIZE, 0, GL_RED, GL_UNSIGNED_BYTE, h->zero);
    glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, 4, 4, GL_RED, GL_UNSIGNED_BYTE, white4);
    h->atlas_x = 6;
    h->atlas_y = 0;
    h->row_h = 0;
    h->glyph_count = 0;
    memset(h->glyph_slots, 0, sizeof(h->glyph_slots));
}

static BsgGlyph *glyph_for(BsGlHud *h, int cp) {
    uint32_t slot = ((uint32_t)cp * 2654435761u) & (uint32_t)(GLYPH_SLOTS - 1);
    for (;;) {
        int entry = h->glyph_slots[slot];
        if (entry == 0) {
            break;
        }
        if (h->glyphs[entry - 1].codepoint == cp) {
            return &h->glyphs[entry - 1];
        }
        slot = (slot + 1u) & (uint32_t)(GLYPH_SLOTS - 1);
    }
    if (h->glyph_count >= MAX_GLYPHS || h->font_count == 0) {
        return NULL;
    }
    int fi = -1;
    for (int i = 0; i < h->font_count; i++) {
        if (stbtt_FindGlyphIndex(&h->fonts[i].info, cp) != 0) {
            fi = i;
            break;
        }
    }
    if (fi < 0) {
        return NULL;
    }
    const BsgFont *f = &h->fonts[fi];
    int adv = 0, lsb = 0;
    stbtt_GetCodepointHMetrics(&f->info, cp, &adv, &lsb);
    int x0 = 0, y0 = 0, x1 = 0, y1 = 0;
    stbtt_GetCodepointBitmapBox(&f->info, cp, f->scale, f->scale, &x0, &y0, &x1, &y1);
    int w = x1 - x0;
    int hh = y1 - y0;
    if (w < 0) {
        w = 0;
    }
    if (hh < 0) {
        hh = 0;
    }

    BsgGlyph g;
    memset(&g, 0, sizeof(g));
    g.codepoint = cp;
    g.font = fi;
    g.advance = (float)adv * f->scale;
    g.xoff = x0;
    g.yoff = y0;

    if (w > 0 && hh > 0 && w <= 64 && hh <= 64) {
        if (h->atlas_x + w + 1 > ATLAS_SIZE) {
            h->atlas_x = 0;
            h->atlas_y += h->row_h + 1;
            h->row_h = 0;
        }
        if (h->atlas_y + hh + 1 > ATLAS_SIZE) {
            atlas_reset(h);
        }
        static unsigned char tmp[64 * 64];
        memset(tmp, 0, (size_t)w * (size_t)hh);
        stbtt_MakeCodepointBitmap(&f->info, tmp, w, hh, w, f->scale, f->scale, cp);
        glBindTexture(GL_TEXTURE_2D, h->atlas_tex);
        glPixelStorei(GL_UNPACK_ALIGNMENT, 1);
        glTexSubImage2D(GL_TEXTURE_2D, 0, h->atlas_x, h->atlas_y, w, hh, GL_RED, GL_UNSIGNED_BYTE, tmp);
        g.w = w;
        g.h = hh;
        g.u0 = (float)h->atlas_x / (float)ATLAS_SIZE;
        g.v0 = (float)h->atlas_y / (float)ATLAS_SIZE;
        g.u1 = (float)(h->atlas_x + w) / (float)ATLAS_SIZE;
        g.v1 = (float)(h->atlas_y + hh) / (float)ATLAS_SIZE;
        h->atlas_x += w + 1;
        if (hh > h->row_h) {
            h->row_h = hh;
        }
    }
    h->glyphs[h->glyph_count] = g;
    h->glyph_slots[slot] = h->glyph_count + 1;
    return &h->glyphs[h->glyph_count++];
}

static float text_width(BsGlHud *h, const char *text) {
    const unsigned char *p = (const unsigned char *)text;
    float w = 0.0f;
    while (*p) {
        int cp = utf8_next(&p);
        BsgGlyph *g = glyph_for(h, cp);
        if (g) {
            w += g->advance;
        }
    }
    return w;
}

static void add_quad(BsGlHud *h, float x0, float y0, float x1, float y1, float u0, float v0, float u1, float v1,
                     float r, float g, float b, float a, int fb_w, int fb_h) {
    if (h->vert_count + 6 > MAX_VERTS) {
        return;
    }
    float nx0 = x0 / (float)fb_w * 2.0f - 1.0f;
    float nx1 = x1 / (float)fb_w * 2.0f - 1.0f;
    float ny0 = 1.0f - y0 / (float)fb_h * 2.0f;
    float ny1 = 1.0f - y1 / (float)fb_h * 2.0f;
    BsgVert *v = &h->verts[h->vert_count];
    v[0] = (BsgVert){nx0, ny0, u0, v0, r, g, b, a};
    v[1] = (BsgVert){nx1, ny0, u1, v0, r, g, b, a};
    v[2] = (BsgVert){nx1, ny1, u1, v1, r, g, b, a};
    v[3] = (BsgVert){nx0, ny0, u0, v0, r, g, b, a};
    v[4] = (BsgVert){nx1, ny1, u1, v1, r, g, b, a};
    v[5] = (BsgVert){nx0, ny1, u0, v1, r, g, b, a};
    h->vert_count += 6;
}

static void add_rect(BsGlHud *h, float x, float y, float w, float hh, const float color[3], float a, int fb_w,
                     int fb_h) {
    float wu = 0.5f / (float)ATLAS_SIZE;
    add_quad(h, x, y, x + w, y + hh, wu, wu, wu, wu, color[0], color[1], color[2], a, fb_w, fb_h);
}

static void draw_text(BsGlHud *h, const char *text, float x, float baseline, const float color[3], int fb_w,
                      int fb_h) {
    const unsigned char *p = (const unsigned char *)text;
    float pen = x;
    while (*p) {
        int cp = utf8_next(&p);
        BsgGlyph *g = glyph_for(h, cp);
        if (!g) {
            continue;
        }
        if (g->w > 0 && g->h > 0) {
            float qx = floorf(pen + 0.5f) + (float)g->xoff;
            float qy = baseline + (float)g->yoff;
            add_quad(h, qx, qy, qx + (float)g->w, qy + (float)g->h, g->u0, g->v0, g->u1, g->v1, color[0], color[1],
                     color[2], 1.0f, fb_w, fb_h);
        }
        pen += g->advance;
    }
}

static int read_font_file(const char *path, unsigned char **out) {
    uint8_t *buf = NULL;
    size_t len = 0;
    if (bsg_read_file(path, &buf, &len) != 0 || len < 64) {
        free(buf);
        return 0;
    }
    *out = (unsigned char *)buf;
    return 1;
}

static void font_candidates(const char **cands, int *count) {
    int n = 0;
    const char *env = getenv("BLOODSTONE_FONT");
    if (env && env[0]) {
        cands[n++] = env;
    }
#if defined(_WIN32)
    cands[n++] = "C:\\Windows\\Fonts\\YuGothM.ttc";
    cands[n++] = "C:\\Windows\\Fonts\\meiryo.ttc";
    cands[n++] = "C:\\Windows\\Fonts\\msgothic.ttc";
    cands[n++] = "C:\\Windows\\Fonts\\arial.ttf";
#elif defined(__APPLE__)
    cands[n++] = "/System/Library/Fonts/Hiragino Sans GB.ttc";
    cands[n++] = "/System/Library/Fonts/Supplemental/Arial Unicode.ttf";
    cands[n++] = "/System/Library/Fonts/Hiragino Sans GB.ttc";
#else
    cands[n++] = "/usr/share/fonts/opentype/noto/NotoSansCJK-Regular.ttc";
    cands[n++] = "/usr/share/fonts/noto-cjk/NotoSansCJK-Regular.ttc";
    cands[n++] = "/usr/share/fonts/opentype/noto/NotoSansCJK-VF.otf.ttc";
    cands[n++] = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf";
#endif
    *count = n;
}

static GLuint compile_hud_shader(GLenum type, const char *src, char *err, size_t err_cap) {
    GLuint sh = glCreateShader(type);
    glShaderSource(sh, 1, &src, NULL);
    glCompileShader(sh);
    GLint ok = 0;
    glGetShaderiv(sh, GL_COMPILE_STATUS, &ok);
    if (!ok) {
        GLchar log[512];
        glGetShaderInfoLog(sh, (GLsizei)sizeof(log), NULL, log);
        snprintf(err, err_cap, "Failed to compile the HUD shader: %s", log);
        glDeleteShader(sh);
        return 0;
    }
    return sh;
}

static const char *hud_vs = "#version 330 core\n"
                            "in vec2 a_pos;\n"
                            "in vec2 a_uv;\n"
                            "in vec4 a_color;\n"
                            "out vec2 v_uv;\n"
                            "out vec4 v_color;\n"
                            "void main() {\n"
                            "    v_uv = a_uv;\n"
                            "    v_color = a_color;\n"
                            "    gl_Position = vec4(a_pos, 0.0, 1.0);\n"
                            "}\n";

static const char *hud_fs = "#version 330 core\n"
                            "in vec2 v_uv;\n"
                            "in vec4 v_color;\n"
                            "uniform sampler2D u_atlas;\n"
                            "out vec4 frag_color;\n"
                            "void main() {\n"
                            "    float cov = texture(u_atlas, v_uv).r;\n"
                            "    frag_color = vec4(v_color.rgb, v_color.a * cov);\n"
                            "}\n";

int bsg_hud_create(BsGlHud **out, char *err, size_t err_cap) {
    BsGlHud *h = (BsGlHud *)calloc(1, sizeof(BsGlHud));
    if (!h) {
        snprintf(err, err_cap, "Could not allocate memory for the HUD");
        return -1;
    }
    const char *cands[16];
    int nc = 0;
    font_candidates(cands, &nc);
    for (int i = 0; i < nc && h->font_count < MAX_FONTS; i++) {
        unsigned char *data = NULL;
        if (!read_font_file(cands[i], &data)) {
            continue;
        }
        int offset = stbtt_GetFontOffsetForIndex(data, 0);
        if (offset < 0 || !stbtt_InitFont(&h->fonts[h->font_count].info, data, offset)) {
            free(data);
            continue;
        }
        BsgFont *f = &h->fonts[h->font_count];
        f->data = data;
        f->scale = stbtt_ScaleForPixelHeight(&f->info, FONT_PX);
        int a = 0, d = 0, lg = 0;
        stbtt_GetFontVMetrics(&f->info, &a, &d, &lg);
        f->ascent = (float)a * f->scale;
        f->descent = (float)d * f->scale;
        f->active = 1;
        h->font_count++;
    }
    if (h->font_count == 0) {
        free(h);
        snprintf(err, err_cap,
                 "No font found for the HUD (set BLOODSTONE_FONT to a TTF/TTC file)");
        return -1;
    }
    h->ascent = h->fonts[0].ascent;
    h->descent = h->fonts[0].descent;

    h->zero = (unsigned char *)calloc(1, ATLAS_SIZE * ATLAS_SIZE);
    h->verts = (BsgVert *)calloc(MAX_VERTS, sizeof(BsgVert));
    if (!h->zero || !h->verts) {
        free(h->zero);
        free(h->verts);
        free(h);
        snprintf(err, err_cap, "Could not allocate memory for the HUD");
        return -1;
    }

    GLuint vs = compile_hud_shader(GL_VERTEX_SHADER, hud_vs, err, err_cap);
    GLuint fs = vs ? compile_hud_shader(GL_FRAGMENT_SHADER, hud_fs, err, err_cap) : 0;
    if (!vs || !fs) {
        if (vs) {
            glDeleteShader(vs);
        }
        free(h->zero);
        free(h->verts);
        for (int i = 0; i < h->font_count; i++) {
            free(h->fonts[i].data);
        }
        free(h);
        return -1;
    }
    h->prog = glCreateProgram();
    glAttachShader(h->prog, vs);
    glAttachShader(h->prog, fs);
    glBindAttribLocation(h->prog, 0, "a_pos");
    glBindAttribLocation(h->prog, 1, "a_uv");
    glBindAttribLocation(h->prog, 2, "a_color");
    glBindFragDataLocation(h->prog, 0, "frag_color");
    glLinkProgram(h->prog);
    glDeleteShader(vs);
    glDeleteShader(fs);
    GLint ok = 0;
    glGetProgramiv(h->prog, GL_LINK_STATUS, &ok);
    if (!ok) {
        GLchar log[512];
        glGetProgramInfoLog(h->prog, (GLsizei)sizeof(log), NULL, log);
        snprintf(err, err_cap, "Failed to link the HUD shader: %s", log);
        glDeleteProgram(h->prog);
        free(h->zero);
        free(h->verts);
        for (int i = 0; i < h->font_count; i++) {
            free(h->fonts[i].data);
        }
        free(h);
        return -1;
    }
    h->u_atlas = glGetUniformLocation(h->prog, "u_atlas");

    glGenTextures(1, &h->atlas_tex);
    glBindTexture(GL_TEXTURE_2D, h->atlas_tex);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, GL_NEAREST);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
    glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
    h->atlas_x = 6;
    h->atlas_y = 0;
    h->row_h = 0;
    atlas_reset(h);

    glGenVertexArrays(1, &h->vao);
    glGenBuffers(1, &h->vbo);
    glBindVertexArray(h->vao);
    glBindBuffer(GL_ARRAY_BUFFER, h->vbo);
    glBufferData(GL_ARRAY_BUFFER, (GLsizeiptr)(MAX_VERTS * sizeof(BsgVert)), NULL, GL_DYNAMIC_DRAW);
    glEnableVertexAttribArray(0);
    glVertexAttribPointer(0, 2, GL_FLOAT, GL_FALSE, (GLsizei)sizeof(BsgVert), (const void *)0);
    glEnableVertexAttribArray(1);
    glVertexAttribPointer(1, 2, GL_FLOAT, GL_FALSE, (GLsizei)sizeof(BsgVert), (const void *)(size_t)8);
    glEnableVertexAttribArray(2);
    glVertexAttribPointer(2, 4, GL_FLOAT, GL_FALSE, (GLsizei)sizeof(BsgVert), (const void *)(size_t)16);
    glBindVertexArray(0);
    glBindBuffer(GL_ARRAY_BUFFER, 0);

    *out = h;
    return 0;
}

void bsg_hud_destroy(BsGlHud *h) {
    if (!h) {
        return;
    }
    if (h->vbo) {
        glDeleteBuffers(1, &h->vbo);
    }
    if (h->vao) {
        glDeleteVertexArrays(1, &h->vao);
    }
    if (h->atlas_tex) {
        glDeleteTextures(1, &h->atlas_tex);
    }
    if (h->prog) {
        glDeleteProgram(h->prog);
    }
    for (int i = 0; i < h->font_count; i++) {
        free(h->fonts[i].data);
    }
    free(h->zero);
    free(h->verts);
    free(h);
}

int bsg_hud_button_at(const BsGlHud *h, int x, int y) {
    if (!h || !h->btn_valid) {
        return -1;
    }
    for (int i = 0; i < BSG_HUD_BTN_COUNT; i++) {
        const BsgRect *r = &h->btn_rects[i];
        if (x >= r->x && x < r->x + r->w && y >= r->y && y < r->y + r->h) {
            return i;
        }
    }
    return -1;
}

static const char *view_label(int mode) {
    switch (mode) {
        case 1:
            return "Albedo";
        case 2:
            return "Normal";
        case 3:
            return "Shadow";
        default:
            return "Lighting";
    }
}

static void flush(BsGlHud *h, int fb_w, int fb_h) {
    (void)fb_w;
    (void)fb_h;
    if (h->vert_count == 0) {
        return;
    }
    glDisable(GL_DEPTH_TEST);
    glDisable(GL_CULL_FACE);
    glDisable(GL_SCISSOR_TEST);
    glEnable(GL_BLEND);
    glBlendFunc(GL_SRC_ALPHA, GL_ONE_MINUS_SRC_ALPHA);
    glUseProgram(h->prog);
    glActiveTexture(GL_TEXTURE0);
    glBindTexture(GL_TEXTURE_2D, h->atlas_tex);
    glUniform1i(h->u_atlas, 0);
    glBindVertexArray(h->vao);
    glBindBuffer(GL_ARRAY_BUFFER, h->vbo);
    glBufferSubData(GL_ARRAY_BUFFER, 0, (GLsizeiptr)(h->vert_count * sizeof(BsgVert)), h->verts);
    glDrawArrays(GL_TRIANGLES, 0, h->vert_count);
    glBindVertexArray(0);
    glBindBuffer(GL_ARRAY_BUFFER, 0);
    glUseProgram(0);
    glDisable(GL_BLEND);
    glEnable(GL_DEPTH_TEST);
}

void bsg_hud_draw(BsGlHud *h, int fb_w, int fb_h, const BsHudState *st) {
    if (!h) {
        return;
    }
    if (!st->visible || fb_w <= 0 || fb_h <= 0) {
        h->btn_valid = 0;
        return;
    }
    h->vert_count = 0;

    float col_bar[3], col_border[3], col_primary[3], col_secondary[3];
    float col_btn[3], col_btn_hover[3], col_btn_down[3], col_btn_border[3];
    float col_auto_bg[3], col_auto_border[3], col_auto_text[3];
    hex_rgb(0x12151c, col_bar);
    hex_rgb(0x262b36, col_border);
    hex_rgb(0xe7e9ee, col_primary);
    hex_rgb(0x9aa3b2, col_secondary);
    hex_rgb(0x1e2430, col_btn);
    hex_rgb(0x262d3b, col_btn_hover);
    hex_rgb(0x2c3545, col_btn_down);
    hex_rgb(0x363e4e, col_btn_border);
    hex_rgb(0x17323b, col_auto_bg);
    hex_rgb(0x2f7f92, col_auto_border);
    hex_rgb(0xd9f3fa, col_auto_text);

    const char *labels[BSG_HUD_BTN_COUNT] = {
        st->paused ? "Play" : "Pause", "Step", "Reset", "Auto-orbit", view_label(st->view_mode), "Fly",
    };

    int x = PAD_X;
    for (int i = 0; i < BSG_HUD_BTN_COUNT; i++) {
        int w = (int)lroundf(text_width(h, labels[i])) + BTN_PAD * 2;
        h->btn_rects[i] = (BsgRect){(float)x, (float)BTN_Y, w, BTN_H};
        x += w + BTN_GAP;
    }
    h->btn_valid = 1;
    int left_end = x - BTN_GAP;

    add_rect(h, 0, 0, (float)fb_w, (float)BAR_H, col_bar, 1.0f, fb_w, fb_h);
    add_rect(h, 0, (float)(BAR_H - 1), (float)fb_w, 1.0f, col_border, 1.0f, fb_w, fb_h);

    float line_h = h->ascent - h->descent;
    float btn_baseline = (float)BTN_Y + (float)(BTN_H - line_h) * 0.5f + h->ascent;

    for (int i = 0; i < BSG_HUD_BTN_COUNT; i++) {
        const BsgRect *r = &h->btn_rects[i];
        int hover = st->pointer_down && st->pointer_x >= r->x && st->pointer_x < r->x + r->w &&
                    st->pointer_y >= r->y && st->pointer_y < r->y + r->h;
        int on = (i == BSG_HUD_BTN_AUTO && st->auto_orbit) || (i == BSG_HUD_BTN_FLY && st->fly_enabled);
        const float *bg = on ? col_auto_bg : (hover ? col_btn_down : col_btn);
        const float *bd = on ? col_auto_border : col_btn_border;
        add_rect(h, r->x, r->y, (float)r->w, (float)r->h, bd, 1.0f, fb_w, fb_h);
        add_rect(h, r->x + 1, r->y + 1, (float)(r->w - 2), (float)(r->h - 2), bg, 1.0f, fb_w, fb_h);
    }
    for (int i = 0; i < BSG_HUD_BTN_COUNT; i++) {
        const BsgRect *r = &h->btn_rects[i];
        int on = (i == BSG_HUD_BTN_AUTO && st->auto_orbit) || (i == BSG_HUD_BTN_FLY && st->fly_enabled);
        float tw = text_width(h, labels[i]);
        float tx0 = r->x + ((float)r->w - tw) * 0.5f;
        draw_text(h, labels[i], tx0, btn_baseline, on ? col_auto_text : col_primary, fb_w, fb_h);
    }

    float right_limit = (float)left_end + 12.0f;
    if (st->fly_enabled) {
        const char *fly_text = "FLY";
        float tw = text_width(h, fly_text);
        float bx = (float)left_end + 12.0f;
        float bw = tw + 12.0f;
        add_rect(h, bx, (float)BTN_Y, bw, (float)BTN_H, col_auto_border, 1.0f, fb_w, fb_h);
        add_rect(h, bx + 1.0f, (float)BTN_Y + 1.0f, bw - 2.0f, (float)BTN_H - 2.0f, col_auto_bg, 1.0f, fb_w, fb_h);
        draw_text(h, fly_text, bx + 6.0f, btn_baseline, col_auto_text, fb_w, fb_h);
        right_limit = bx + bw + 12.0f;
    }

    char sel[160];
    if (st->selection[0]) {
        snprintf(sel, sizeof(sel), "Selected: %s", st->selection);
    } else {
        snprintf(sel, sizeof(sel), "Selected: none");
    }
    char stats[160];
    snprintf(stats, sizeof(stats), "Entities %d · Bodies %d · Substeps %d", st->entities, st->bodies,
             st->substeps);
    char fpsbuf[160];
    if (st->has_fps) {
        snprintf(fpsbuf, sizeof(fpsbuf), "%d fps · p95 %.1f ms", (int)lround(st->fps), st->p95_ms);
    } else {
        snprintf(fpsbuf, sizeof(fpsbuf), "-- fps");
    }

    const char *right_texts[3] = {fpsbuf, stats, sel};
    const float *right_cols[3] = {col_secondary, col_secondary, col_primary};
    float rx = (float)fb_w - PAD_X;
    float right_baseline = (float)BTN_Y + (float)(BTN_H - line_h) * 0.5f + h->ascent;
    for (int i = 0; i < 3; i++) {
        float tw = text_width(h, right_texts[i]);
        float x0 = rx - tw;
        if (x0 < right_limit) {
            break;
        }
        draw_text(h, right_texts[i], x0, right_baseline, right_cols[i], fb_w, fb_h);
        rx = x0 - 14.0f;
    }

    flush(h, fb_w, fb_h);
}
