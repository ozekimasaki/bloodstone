precision highp float;
precision highp int;
precision highp sampler2DArray;

in vec2 v_ndc;
out vec4 frag_color;

uniform sampler2DArray u_moment_tex;
uniform float u_layer;
uniform vec2 u_dir;
uniform vec2 u_texel;

void main() {
    vec2 uv = v_ndc * 0.5 + 0.5;
    float w0 = 0.227027;
    float w1 = 0.1945946;
    float w2 = 0.1216216;
    float w3 = 0.054054;
    float w4 = 0.016216;
    vec2 sum = texture(u_moment_tex, vec3(uv, u_layer)).rg * w0;
    vec2 o1 = u_dir * u_texel * 1.0;
    vec2 o2 = u_dir * u_texel * 2.0;
    vec2 o3 = u_dir * u_texel * 3.0;
    vec2 o4 = u_dir * u_texel * 4.0;
    sum += (texture(u_moment_tex, vec3(uv + o1, u_layer)).rg + texture(u_moment_tex, vec3(uv - o1, u_layer)).rg) * w1;
    sum += (texture(u_moment_tex, vec3(uv + o2, u_layer)).rg + texture(u_moment_tex, vec3(uv - o2, u_layer)).rg) * w2;
    sum += (texture(u_moment_tex, vec3(uv + o3, u_layer)).rg + texture(u_moment_tex, vec3(uv - o3, u_layer)).rg) * w3;
    sum += (texture(u_moment_tex, vec3(uv + o4, u_layer)).rg + texture(u_moment_tex, vec3(uv - o4, u_layer)).rg) * w4;
    frag_color = vec4(sum, 0.0, 1.0);
}