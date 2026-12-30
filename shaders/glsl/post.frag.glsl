precision highp float;
precision highp int;
precision highp sampler2D;
in vec2 v_ndc;
out vec4 frag_color;
uniform sampler2D u_src;
uniform sampler2D u_depth;
uniform int u_op;
uniform int u_mode;
uniform vec4 u_p0;
uniform vec4 u_p1;
uniform vec2 u_texel;
vec3 aces(vec3 x) {
    return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
}
vec3 agx_contrast(vec3 x) {
    vec3 x2 = x * x;
    vec3 x4 = x2 * x2;
    return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
vec3 agx(vec3 color) {
    const mat3 inset = mat3(
        vec3(0.856627153315983, 0.137318972929847, 0.11189821299995),
        vec3(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
        vec3(0.0482516061458583, 0.101439036467562, 0.811302368396859));
    const mat3 outset = mat3(
        vec3(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
        vec3(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
        vec3(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405));
    color = inset * color;
    color = max(color, vec3(1e-10));
    color = log2(color);
    color = clamp(color, vec3(-12.47), vec3(4.026));
    color = (color + 12.47) / 16.496;
    color = agx_contrast(color);
    color = outset * color;
    return pow(max(color, vec3(0.0)), vec3(2.2));
}
vec3 neutral(vec3 color) {
    const float start = 0.76;
    const float desat = 0.15;
    float x = min(color.r, min(color.g, color.b));
    float offset = x < 0.08 ? x - 6.25 * x * x : 0.04;
    color -= offset;
    float peak = max(color.r, max(color.g, color.b));
    if (peak < start) return color;
    float d = 1.0 - start;
    float newPeak = 1.0 - d * d / (peak + d - start);
    color *= newPeak / peak;
    float g = 1.0 - 1.0 / (desat * (peak - newPeak) + 1.0);
    return mix(color, vec3(newPeak), g);
}
vec3 tonemap(vec3 c) {
    if (u_mode == 1) return c / (c + vec3(1.0));
    if (u_mode == 2) return clamp(c, 0.0, 1.0);
    if (u_mode == 3) return c;
    if (u_mode == 4) return agx(c);
    if (u_mode == 5) return neutral(c);
    return aces(c);
}
void main() {
    vec2 uv = v_ndc * 0.5 + 0.5;
    vec3 c = texture(u_src, uv).rgb;
    if (u_op == 0) {
        c = tonemap(c * u_p0.x);
        c = pow(c, vec3(1.0 / max(u_p0.y, 0.01)));
        if (u_p0.z > 0.5) {
            float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
            c += vec3((n - 0.5) / 255.0);
        }
    } else if (u_op == 1) {
        vec3 sum = vec3(0.0);
        for (int i = -2; i <= 2; i++) {
            for (int j = -2; j <= 2; j++) {
                vec3 s = texture(u_src, uv + vec2(float(i), float(j)) * u_texel * u_p0.z).rgb;
                float l = dot(s, vec3(0.2126, 0.7152, 0.0722));
                sum += s * max(l - u_p0.x, 0.0);
            }
        }
        c += sum * (u_p0.y / 25.0);
    } else if (u_op == 2) {
        vec3 nw = texture(u_src, uv + vec2(-1.0, -1.0) * u_texel).rgb;
        vec3 ne = texture(u_src, uv + vec2(1.0, -1.0) * u_texel).rgb;
        vec3 sw = texture(u_src, uv + vec2(-1.0, 1.0) * u_texel).rgb;
        vec3 se = texture(u_src, uv + vec2(1.0, 1.0) * u_texel).rgb;
        vec3 m = texture(u_src, uv).rgb;
        vec3 luma = vec3(0.299, 0.587, 0.114);
        float lnw = dot(nw, luma), lne = dot(ne, luma), lsw = dot(sw, luma), lse = dot(se, luma), lm = dot(m, luma);
        float lmin = min(lm, min(min(lnw, lne), min(lsw, lse)));
        float lmax = max(lm, max(max(lnw, lne), max(lsw, lse)));
        vec2 dir = vec2(-((lnw + lne) - (lsw + lse)), ((lnw + lsw) - (lne + lse)));
        float reduce = max((lnw + lne + lsw + lse) * 0.03125, 0.0078125);
        float rcp = 1.0 / (min(abs(dir.x), abs(dir.y)) + reduce);
        dir = clamp(dir * rcp, vec2(-8.0), vec2(8.0)) * u_texel;
        vec3 a = 0.5 * (texture(u_src, uv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(u_src, uv + dir * (2.0 / 3.0 - 0.5)).rgb);
        vec3 b = a * 0.5 + 0.25 * (texture(u_src, uv + dir * -0.5).rgb + texture(u_src, uv + dir * 0.5).rgb);
        float lb = dot(b, luma);
        c = (lb < lmin || lb > lmax) ? a : b;
    } else if (u_op == 3) {
        vec2 d = uv - vec2(0.5);
        float v = smoothstep(u_p0.y, u_p0.y - max(u_p0.z, 0.001), length(d));
        c *= mix(1.0 - u_p0.x, 1.0, v);
    } else if (u_op == 4) {
        float near = u_p1.x;
        float far = u_p1.y;
        float fov = u_p0.w;
        float aspect = u_texel.y / u_texel.x;
        float radius = u_p0.x;
        float intensity = u_p0.y;
        float bias = u_p0.z;
        float d = texture(u_depth, uv).r;
        float z;
        if (u_p1.z > 0.5) {
            z = near * far / (far - d * (far - near));
        } else {
            float ndc = 2.0 * d - 1.0;
            z = 2.0 * near * far / (far + near - ndc * (far - near));
        }
        float tanHalf = tan(fov * 0.5);
        float ao = 0.0;
        const int N = 12;
        for (int i = 0; i < N; i++) {
            float fi = float(i);
            float ang = fi * 2.399963;
            float rad = sqrt((fi + 0.5) / float(N));
            vec2 off = vec2(cos(ang), sin(ang)) * rad * (radius / max(z, 0.1)) / tanHalf * 0.5;
            off.x /= aspect;
            vec2 suv = clamp(uv + off, vec2(0.0), vec2(1.0));
            float sd = texture(u_depth, suv).r;
            float sz;
            if (u_p1.z > 0.5) {
                sz = near * far / (far - sd * (far - near));
            } else {
                float sndc = 2.0 * sd - 1.0;
                sz = 2.0 * near * far / (far + near - sndc * (far - near));
            }
            float dz = z - sz;
            float rangeCheck = smoothstep(0.0, 1.0, radius / max(abs(dz), 1e-4));
            ao += (dz > bias ? 1.0 : 0.0) * rangeCheck;
        }
        ao = 1.0 - (ao / float(N)) * intensity;
        float fade = clamp(1.0 - z / (far * 0.3), 0.0, 1.0);
        ao = mix(1.0, ao, fade);
        c *= clamp(ao, 0.0, 1.0);
    } else if (u_op == 5) {
        float focus = u_p0.x;
        float aperture = u_p0.y;
        float maxCoC = u_p0.z;
        float near = u_p1.x;
        float far = u_p1.y;
        float d = texture(u_depth, uv).r;
        float z;
        if (u_p1.z > 0.5) {
            z = near * far / (far - d * (far - near));
        } else {
            float ndc = 2.0 * d - 1.0;
            z = 2.0 * near * far / (far + near - ndc * (far - near));
        }
        float coc = clamp(abs(z - focus) * aperture, 0.0, maxCoC);
        const vec2 poisson[12] = vec2[12](
            vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457),
            vec2(-0.203, 0.621), vec2(0.962, -0.195), vec2(0.473, -0.480),
            vec2(0.519, 0.767), vec2(0.185, -0.893), vec2(0.507, 0.064),
            vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));
        vec3 sum = c;
        float w = 1.0;
        for (int i = 0; i < 12; i++) {
            vec2 off = poisson[i] * coc * u_texel;
            sum += texture(u_src, clamp(uv + off, vec2(0.0), vec2(1.0))).rgb;
            w += 1.0;
        }
        c = sum / w;
    }
    frag_color = vec4(c, 1.0);
}
