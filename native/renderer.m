#import "renderer.h"
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <mach-o/dyld.h>

NSString *const BSRendererErrorDomain = @"BSRendererErrorDomain";

static const int BS_MAX_MESHES = 32;
static const int BS_MAX_VERTICES = 32768;
static const int BS_MAX_INDICES = 131072;
#define BS_MAX_TEXTURES 64
#define BS_ENV_SLOTS 2
#define BS_ENV_SIZE 64
#define BS_ENV_LEVELS 7
#define BS_BRDF_SIZE 64
static const size_t BS_TEX_STAGE_BYTES = 1024 * 1024 * 4;
static const float BS_SELECTION_COLOR[3] = { 0.30f, 0.90f, 1.00f };
static const float BS_SELECTION_MARGIN = 0.04f;

static NSError *bs_error(NSInteger code, NSString *message) {
    return [NSError errorWithDomain:BSRendererErrorDomain
                               code:code
                           userInfo:@{ NSLocalizedDescriptionKey: message }];
}

// シェーダー探索順: 環境変数 BLOODSTONE_SHADERS → 実行ファイルの ../shaders/msl/shaders.metal → カレントディレクトリ
static NSString *bs_load_shader_source(NSError **error) {
    NSFileManager *fm = [NSFileManager defaultManager];
    NSMutableArray<NSString *> *candidates = [NSMutableArray array];
    const char *env = getenv("BLOODSTONE_SHADERS");
    if (env && env[0] != '\0') {
        NSString *p = [NSString stringWithUTF8String:env];
        BOOL isDir = NO;
        if ([fm fileExistsAtPath:p isDirectory:&isDir] && isDir) {
            [candidates addObject:[p stringByAppendingPathComponent:@"shaders.metal"]];
        } else {
            [candidates addObject:p];
        }
    }
    char exe[PATH_MAX];
    uint32_t exeSize = (uint32_t)sizeof(exe);
    if (_NSGetExecutablePath(exe, &exeSize) == 0) {
        NSString *exePath = [NSString stringWithUTF8String:exe];
        NSString *dir = [exePath stringByDeletingLastPathComponent];
        NSString *rel = [dir stringByAppendingPathComponent:@"../shaders/msl/shaders.metal"];
        [candidates addObject:[rel stringByStandardizingPath]];
    }
    [candidates addObject:@"shaders/msl/shaders.metal"];

    for (NSString *path in candidates) {
        NSError *readError = nil;
        NSString *source = [NSString stringWithContentsOfFile:path encoding:NSUTF8StringEncoding error:&readError];
        if (source) {
            return source;
        }
    }
    if (error) {
        *error = bs_error(BSRendererErrorShader,
                          [NSString stringWithFormat:@"Could not read shader file: %@",
                                                     candidates.lastObject ?: @"shaders/msl/shaders.metal"]);
    }
    return nil;
}

static id<MTLDepthStencilState> bs_depth_state(id<MTLDevice> device, MTLCompareFunction compare, BOOL write) {
    MTLDepthStencilDescriptor *d = [MTLDepthStencilDescriptor new];
    d.depthCompareFunction = compare;
    d.depthWriteEnabled = write;
    return [device newDepthStencilStateWithDescriptor:d];
}

static MTLVertexDescriptor *bs_main_vertex_descriptor(void) {
    MTLVertexDescriptor *vd = [MTLVertexDescriptor vertexDescriptor];
    vd.attributes[0].format = MTLVertexFormatFloat3;
    vd.attributes[0].offset = 0;
    vd.attributes[0].bufferIndex = 0;
    vd.attributes[1].format = MTLVertexFormatFloat3;
    vd.attributes[1].offset = 12;
    vd.attributes[1].bufferIndex = 0;
    vd.attributes[2].format = MTLVertexFormatFloat2;
    vd.attributes[2].offset = 24;
    vd.attributes[2].bufferIndex = 0;
    vd.attributes[3].format = MTLVertexFormatFloat4;
    vd.attributes[3].offset = 32;
    vd.attributes[3].bufferIndex = 0;
    vd.attributes[4].format = MTLVertexFormatFloat4;
    vd.attributes[4].offset = 48;
    vd.attributes[4].bufferIndex = 0;
    vd.layouts[0].stride = 64;
    vd.layouts[0].stepFunction = MTLVertexStepFunctionPerVertex;
    vd.layouts[0].stepRate = 1;
    return vd;
}

static MTLVertexDescriptor *bs_line_vertex_descriptor(void) {
    MTLVertexDescriptor *vd = [MTLVertexDescriptor vertexDescriptor];
    vd.attributes[0].format = MTLVertexFormatFloat3;
    vd.attributes[0].offset = 0;
    vd.attributes[0].bufferIndex = 0;
    vd.layouts[0].stride = 12;
    vd.layouts[0].stepFunction = MTLVertexStepFunctionPerVertex;
    vd.layouts[0].stepRate = 1;
    return vd;
}

static id<MTLRenderPipelineState> bs_pipeline(id<MTLDevice> device,
                                              id<MTLLibrary> library,
                                              NSString *vertexName,
                                              NSString *fragmentName,
                                              MTLPixelFormat colorFormat,
                                              MTLVertexDescriptor *vertexDescriptor,
                                              NSUInteger sampleCount,
                                              BOOL blend,
                                              NSError **error) {
    MTLRenderPipelineDescriptor *d = [MTLRenderPipelineDescriptor new];
    d.label = vertexName;
    d.vertexFunction = [library newFunctionWithName:vertexName];
    d.fragmentFunction = fragmentName ? [library newFunctionWithName:fragmentName] : nil;
    if (!d.vertexFunction || (fragmentName && !d.fragmentFunction)) {
        if (error) {
            *error = bs_error(BSRendererErrorShader,
                              [NSString stringWithFormat:@"Shader function %@ / %@ not found.",
                                                         vertexName, fragmentName ?: @"(none)"]);
        }
        return nil;
    }
    if (colorFormat != MTLPixelFormatInvalid) {
        d.colorAttachments[0].pixelFormat = colorFormat;
        if (blend) {
            d.colorAttachments[0].blendingEnabled = YES;
            d.colorAttachments[0].sourceRGBBlendFactor = MTLBlendFactorSourceAlpha;
            d.colorAttachments[0].destinationRGBBlendFactor = MTLBlendFactorOneMinusSourceAlpha;
            d.colorAttachments[0].rgbBlendOperation = MTLBlendOperationAdd;
            d.colorAttachments[0].sourceAlphaBlendFactor = MTLBlendFactorZero;
            d.colorAttachments[0].destinationAlphaBlendFactor = MTLBlendFactorOne;
            d.colorAttachments[0].alphaBlendOperation = MTLBlendOperationAdd;
        }
    }
    d.depthAttachmentPixelFormat = MTLPixelFormatDepth32Float;
    d.vertexDescriptor = vertexDescriptor;
    d.rasterSampleCount = sampleCount;
    NSError *pipelineError = nil;
    id<MTLRenderPipelineState> state = [device newRenderPipelineStateWithDescriptor:d error:&pipelineError];
    if (!state && error) {
        *error = bs_error(BSRendererErrorShader,
                          [NSString stringWithFormat:@"Failed to create pipeline %@: %@",
                                                     vertexName, pipelineError.localizedDescription ?: @"unknown"]);
    }
    return state;
}

static id<MTLTexture> bs_white_texture(id<MTLDevice> device) {
    MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                                 width:1 height:1 mipmapped:NO];
    d.usage = MTLTextureUsageShaderRead;
    id<MTLTexture> t = [device newTextureWithDescriptor:d];
    const uint8_t px[4] = { 255, 255, 255, 255 };
    [t replaceRegion:MTLRegionMake2D(0, 0, 1, 1) mipmapLevel:0 withBytes:px bytesPerRow:4];
    return t;
}

static id<MTLTexture> bs_dummy_cube(id<MTLDevice> device) {
    MTLTextureDescriptor *d = [MTLTextureDescriptor textureCubeDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                                    size:1 mipmapped:NO];
    d.usage = MTLTextureUsageShaderRead;
    id<MTLTexture> t = [device newTextureWithDescriptor:d];
    const uint8_t px[4] = { 0, 0, 0, 255 };
    for (NSUInteger f = 0; f < 6; f++) {
        [t replaceRegion:MTLRegionMake2D(0, 0, 1, 1) mipmapLevel:0 slice:f withBytes:px bytesPerRow:4 bytesPerImage:4];
    }
    return t;
}

static id<MTLTexture> bs_brdf_texture(id<MTLDevice> device, bloodstone_World *world) {
    uint8_t lut[BS_BRDF_SIZE * BS_BRDF_SIZE * 4];
    if (bs_brdf_lut(world, lut, sizeof(lut)) != 0) {
        return nil;
    }
    MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                                 width:BS_BRDF_SIZE height:BS_BRDF_SIZE mipmapped:NO];
    d.usage = MTLTextureUsageShaderRead;
    id<MTLTexture> t = [device newTextureWithDescriptor:d];
    [t replaceRegion:MTLRegionMake2D(0, 0, BS_BRDF_SIZE, BS_BRDF_SIZE) mipmapLevel:0 withBytes:lut bytesPerRow:BS_BRDF_SIZE * 4];
    return t;
}

// web/gl.js の _buildSelectionLines と同じ AABB 線分（24 頂点）を作る。
static bool bs_build_selection_lines(bloodstone_World *world, int selection, float *out) {
    float e[40];
    if (bs_entity_read(world, selection, e, sizeof(e) / sizeof(e[0])) != 0) {
        return false;
    }
    if (e[0] < 0.5f || e[33] < 0.5f) {
        return false;
    }
    float info[8];
    if (bs_mesh_info(world, (int32_t)e[1], info, 8) != 0) {
        return false;
    }
    float modelCols[16];
    if (bs_entity_world_matrix(world, selection, modelCols, 16) != 0) {
        return false;
    }
    simd_float4x4 model = bs_mat4_from_cols(modelCols);
    float minv[3] = { INFINITY, INFINITY, INFINITY };
    float maxv[3] = { -INFINITY, -INFINITY, -INFINITY };
    for (int c = 0; c < 8; c++) {
        float lx = (c & 1) ? info[5] : info[2];
        float ly = (c & 2) ? info[6] : info[3];
        float lz = (c & 4) ? info[7] : info[4];
        simd_float4 w = simd_mul(model, simd_make_float4(lx, ly, lz, 1.0f));
        if (w.x < minv[0]) minv[0] = w.x;
        if (w.y < minv[1]) minv[1] = w.y;
        if (w.z < minv[2]) minv[2] = w.z;
        if (w.x > maxv[0]) maxv[0] = w.x;
        if (w.y > maxv[1]) maxv[1] = w.y;
        if (w.z > maxv[2]) maxv[2] = w.z;
    }
    for (int k = 0; k < 3; k++) {
        minv[k] -= BS_SELECTION_MARGIN;
        maxv[k] += BS_SELECTION_MARGIN;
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
    return true;
}

@implementation BSRenderer {
    id<MTLDevice> _device;
    id<MTLCommandQueue> _commandQueue;
    id<MTLLibrary> _library;
    id<MTLRenderPipelineState> _skyPipeline;
    id<MTLRenderPipelineState> _shadowPipeline;
    id<MTLRenderPipelineState> _mainOpaquePipeline;
    id<MTLRenderPipelineState> _mainBlendPipeline;
    id<MTLRenderPipelineState> _linePipeline;
    id<MTLDepthStencilState> _depthSky;
    id<MTLDepthStencilState> _depthShadow;
    id<MTLDepthStencilState> _depthMain;
    id<MTLDepthStencilState> _depthBlend;
    id<MTLDepthStencilState> _depthLine;
    id<MTLTexture> _shadowTexture[BS_FRAME_MAX_SHADOWS];
    MTLPixelFormat _colorPixelFormat;
    NSUInteger _sampleCount;

    id<MTLBuffer> _meshVB[32];
    id<MTLBuffer> _meshIB[32];
    uint32_t _meshIndexCount[32];
    uint32_t _meshCount;
    uint32_t _meshRevision;
    BOOL _meshesValid;

    id<MTLTexture> _tex[BS_MAX_TEXTURES];
    uint32_t _texRevision;
    BOOL _texValid;
    id<MTLTexture> _envCube[BS_ENV_SLOTS];
    uint32_t _envRevision;
    BOOL _envValid;
    id<MTLTexture> _whiteTex;
    id<MTLTexture> _dummyCube;
    id<MTLTexture> _brdfTex;
    uint8_t *_texStage;

    MTLRenderPassDescriptor *_shadowPass[BS_FRAME_MAX_SHADOWS];
    BOOL _shadowCacheValid;
    int _shadowCacheCount;
    uint32_t _shadowCacheSceneRevision;
    uint32_t _shadowCacheMeshRevision;
    uint32_t _shadowCacheMaterialRevision;
    uint32_t _shadowCacheTextureRevision;
    float _shadowCacheVP[BS_FRAME_MAX_SHADOWS * 16];
    float _shadowCacheTexel[BS_FRAME_MAX_SHADOWS * 4];
    int _shadowCacheCasterCount;
    int _shadowCacheCasterMesh[BS_FRAME_MAX_INSTANCES];
    int _shadowCacheCasterMat[BS_FRAME_MAX_INSTANCES];
    int _shadowCacheCasterFlag[BS_FRAME_MAX_INSTANCES];
    float _shadowCacheModels[BS_FRAME_MAX_INSTANCES * 16];
    uint64_t _shadowPasses;
    uint64_t _shadowSkips;
    uint8_t *_vertexStage;
    uint32_t *_indexStage;
}

+ (instancetype)rendererWithDevice:(id<MTLDevice>)device
                      colorFormat:(MTLPixelFormat)colorFormat
                       sampleCount:(NSUInteger)sampleCount
                             error:(NSError **)error {
    return [[self alloc] initWithDevice:device colorFormat:colorFormat sampleCount:sampleCount error:error];
}

- (instancetype)initWithDevice:(id<MTLDevice>)device
                   colorFormat:(MTLPixelFormat)colorFormat
                   sampleCount:(NSUInteger)sampleCount
                         error:(NSError **)outError {
    self = [super init];
    if (!self) {
        return nil;
    }
    _device = device;
    _colorPixelFormat = colorFormat;
    _sampleCount = sampleCount;
    _commandQueue = [device newCommandQueue];
    if (!_commandQueue) {
        if (outError) {
            *outError = bs_error(BSRendererErrorMetal, @"Could not create the Metal command queue.");
        }
        return nil;
    }
    _vertexStage = malloc((size_t)BS_MAX_VERTICES * 64);
    _indexStage = malloc((size_t)BS_MAX_INDICES * sizeof(uint32_t));
    _texStage = malloc(BS_TEX_STAGE_BYTES);
    if (!_vertexStage || !_indexStage || !_texStage) {
        if (outError) {
            *outError = bs_error(BSRendererErrorMetal, @"Could not allocate the staging buffers.");
        }
        return nil;
    }

    NSString *source = bs_load_shader_source(outError);
    if (!source) {
        return nil;
    }
    NSError *compileError = nil;
    _library = [device newLibraryWithSource:source options:nil error:&compileError];
    if (!_library) {
        if (outError) {
            *outError = bs_error(BSRendererErrorShader,
                                 [NSString stringWithFormat:@"Shader compilation failed:\n%@",
                                                            compileError.localizedDescription ?: @"unknown error"]);
        }
        return nil;
    }

    MTLVertexDescriptor *mainVD = bs_main_vertex_descriptor();
    MTLVertexDescriptor *lineVD = bs_line_vertex_descriptor();

    _skyPipeline = bs_pipeline(device, _library, @"sky_vertex", @"sky_fragment",
                               colorFormat, nil, sampleCount, NO, outError);
    if (!_skyPipeline) {
        return nil;
    }
    _shadowPipeline = bs_pipeline(device, _library, @"shadow_vertex", @"shadow_fragment",
                                  MTLPixelFormatInvalid, mainVD, 1, NO, outError);
    if (!_shadowPipeline) {
        return nil;
    }
    _mainOpaquePipeline = bs_pipeline(device, _library, @"main_vertex", @"main_fragment",
                                      colorFormat, mainVD, sampleCount, NO, outError);
    if (!_mainOpaquePipeline) {
        return nil;
    }
    _mainBlendPipeline = bs_pipeline(device, _library, @"main_vertex", @"main_fragment",
                                     colorFormat, mainVD, sampleCount, YES, outError);
    if (!_mainBlendPipeline) {
        return nil;
    }
    _linePipeline = bs_pipeline(device, _library, @"line_vertex", @"line_fragment",
                                colorFormat, lineVD, sampleCount, NO, outError);
    if (!_linePipeline) {
        return nil;
    }

    _depthSky = bs_depth_state(device, MTLCompareFunctionAlways, NO);
    _depthShadow = bs_depth_state(device, MTLCompareFunctionLess, YES);
    _depthMain = bs_depth_state(device, MTLCompareFunctionLess, YES);
    _depthBlend = bs_depth_state(device, MTLCompareFunctionLess, NO);
    _depthLine = bs_depth_state(device, MTLCompareFunctionLessEqual, NO);
    if (!_depthSky || !_depthShadow || !_depthMain || !_depthBlend || !_depthLine) {
        if (outError) {
            *outError = bs_error(BSRendererErrorMetal, @"Could not create the depth/stencil state.");
        }
        return nil;
    }

    _whiteTex = bs_white_texture(device);
    _dummyCube = bs_dummy_cube(device);
    if (!_whiteTex || !_dummyCube) {
        if (outError) {
            *outError = bs_error(BSRendererErrorMetal, @"Could not create the fallback textures.");
        }
        return nil;
    }

    MTLTextureDescriptor *shadowDesc =
        [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatDepth32Float
                                                           width:BS_SHADOW_SIZE
                                                          height:BS_SHADOW_SIZE
                                                       mipmapped:NO];
    shadowDesc.storageMode = MTLStorageModePrivate;
    shadowDesc.usage = MTLTextureUsageRenderTarget;
    for (int s = 0; s < BS_FRAME_MAX_SHADOWS; s++) {
        _shadowTexture[s] = [device newTextureWithDescriptor:shadowDesc];
        if (!_shadowTexture[s]) {
            if (outError) {
                *outError = bs_error(BSRendererErrorMetal, @"Could not create the shadow texture.");
            }
            return nil;
        }
        _shadowPass[s] = [MTLRenderPassDescriptor renderPassDescriptor];
        _shadowPass[s].depthAttachment.texture = _shadowTexture[s];
        _shadowPass[s].depthAttachment.loadAction = MTLLoadActionClear;
        _shadowPass[s].depthAttachment.clearDepth = 1.0;
        _shadowPass[s].depthAttachment.storeAction = MTLStoreActionStore;
        _shadowPass[s].renderTargetWidth = BS_SHADOW_SIZE;
        _shadowPass[s].renderTargetHeight = BS_SHADOW_SIZE;
    }
    _shadowCacheValid = NO;
    _meshesValid = NO;
    _meshRevision = 0;
    _meshCount = 0;
    _texValid = NO;
    _texRevision = 0;
    _envValid = NO;
    _envRevision = 0;
    return self;
}

- (void)dealloc {
    free(_vertexStage);
    free(_indexStage);
    free(_texStage);
}

- (id<MTLDevice>)device { return _device; }
- (id<MTLCommandQueue>)commandQueue { return _commandQueue; }
- (uint64_t)shadowPasses { return _shadowPasses; }
- (uint64_t)shadowSkips { return _shadowSkips; }
- (MTLPixelFormat)colorPixelFormat { return _colorPixelFormat; }
- (NSUInteger)sampleCount { return _sampleCount; }

- (void)syncMeshesWithWorld:(bloodstone_World *)world {
    uint32_t revision = bs_mesh_revision(world);
    uint32_t count = bs_mesh_count(world);
    if (_meshesValid && revision == _meshRevision && count == _meshCount) {
        return;
    }
    for (uint32_t i = 0; i < _meshCount && i < (uint32_t)BS_MAX_MESHES; i++) {
        _meshVB[i] = nil;
        _meshIB[i] = nil;
        _meshIndexCount[i] = 0;
    }
    _meshCount = 0;
    _meshRevision = revision;
    _meshesValid = YES;
    if (count > (uint32_t)BS_MAX_MESHES) {
        count = (uint32_t)BS_MAX_MESHES;
    }
    for (uint32_t i = 0; i < count; i++) {
        float info[8];
        if (bs_mesh_info(world, (int32_t)i, info, 8) != 0) {
            continue;
        }
        uint32_t vertexCount = (uint32_t)info[0];
        uint32_t indexCount = (uint32_t)info[1];
        if (vertexCount == 0 || vertexCount > (uint32_t)BS_MAX_VERTICES ||
            indexCount == 0 || indexCount > (uint32_t)BS_MAX_INDICES) {
            continue;
        }
        if (bs_mesh_read(world, (int32_t)i, _vertexStage, (size_t)vertexCount * 64, _indexStage, indexCount) != 0) {
            continue;
        }
        _meshVB[i] = [_device newBufferWithBytes:_vertexStage
                                          length:(size_t)vertexCount * 64
                                         options:MTLResourceStorageModeShared];
        _meshIB[i] = [_device newBufferWithBytes:_indexStage
                                          length:(size_t)indexCount * sizeof(uint32_t)
                                         options:MTLResourceStorageModeShared];
        _meshIndexCount[i] = indexCount;
        if (!_meshVB[i] || !_meshIB[i]) {
            _meshVB[i] = nil;
            _meshIB[i] = nil;
            _meshIndexCount[i] = 0;
            continue;
        }
    }
    _meshCount = count;
}

- (void)syncTexturesWithWorld:(bloodstone_World *)world {
    uint32_t revision = bs_texture_revision(world);
    if (_texValid && revision == _texRevision) {
        return;
    }
    for (int i = 0; i < BS_MAX_TEXTURES; i++) {
        _tex[i] = nil;
    }
    _texRevision = revision;
    _texValid = YES;
    for (int idx = 1; idx < BS_MAX_TEXTURES; idx++) {
        float info[8];
        if (bs_texture_info(world, idx, info, 8) != 0 || info[0] < 0.5f) {
            continue;
        }
        uint32_t w = (uint32_t)info[1];
        uint32_t h = (uint32_t)info[2];
        uint32_t mips = (uint32_t)info[3];
        BOOL srgb = info[4] > 0.5f;
        if (w == 0 || h == 0 || mips == 0) {
            continue;
        }
        MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:(srgb ? MTLPixelFormatRGBA8Unorm_sRGB : MTLPixelFormatRGBA8Unorm)
                                                                                     width:w height:h mipmapped:YES];
        d.mipmapLevelCount = mips;
        d.usage = MTLTextureUsageShaderRead;
        id<MTLTexture> t = [_device newTextureWithDescriptor:d];
        if (!t) {
            continue;
        }
        uint32_t lw = w, lh = h;
        BOOL ok = YES;
        for (uint32_t level = 0; level < mips; level++) {
            size_t need = (size_t)lw * lh * 4;
            if (need > BS_TEX_STAGE_BYTES || bs_texture_read(world, idx, level, _texStage, need) != 0) {
                ok = NO;
                break;
            }
            [t replaceRegion:MTLRegionMake2D(0, 0, lw, lh) mipmapLevel:level withBytes:_texStage bytesPerRow:lw * 4];
            if (lw > 1) lw >>= 1;
            if (lh > 1) lh >>= 1;
        }
        _tex[idx] = ok ? t : nil;
    }
    _shadowCacheValid = NO;
}

- (void)syncEnvironmentWithWorld:(bloodstone_World *)world {
    if (!_brdfTex) {
        _brdfTex = bs_brdf_texture(_device, world);
    }
    uint32_t revision = bs_env_revision(world);
    if (_envValid && revision == _envRevision) {
        return;
    }
    for (int s = 0; s < BS_ENV_SLOTS; s++) {
        _envCube[s] = nil;
    }
    _envRevision = revision;
    _envValid = YES;
    for (int s = 0; s < BS_ENV_SLOTS; s++) {
        float info[8];
        if (bs_env_info(world, (uint32_t)s, info, 8) != 0 || info[0] < 0.5f) {
            continue;
        }
        MTLTextureDescriptor *d = [MTLTextureDescriptor textureCubeDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                                                        size:BS_ENV_SIZE mipmapped:YES];
        d.mipmapLevelCount = BS_ENV_LEVELS;
        d.usage = MTLTextureUsageShaderRead;
        id<MTLTexture> t = [_device newTextureWithDescriptor:d];
        if (!t) {
            continue;
        }
        BOOL ok = YES;
        for (int level = 0; level < BS_ENV_LEVELS && ok; level++) {
            uint32_t dim = (uint32_t)(BS_ENV_SIZE >> level);
            if (dim == 0) dim = 1;
            size_t need = (size_t)dim * dim * 4;
            for (int face = 0; face < 6; face++) {
                if (bs_env_read(world, (uint32_t)s, (uint32_t)face, (uint32_t)level, _texStage, need) != 0) {
                    ok = NO;
                    break;
                }
                [t replaceRegion:MTLRegionMake2D(0, 0, dim, dim) mipmapLevel:level slice:face withBytes:_texStage bytesPerRow:dim * 4 bytesPerImage:need];
            }
        }
        _envCube[s] = ok ? t : nil;
    }
}

- (id<MTLTexture>)envCubeForFrame:(const float *)frame {
    int active = (int)frame[BS_HDR_ENV_MAP];
    if (active >= 1 && active <= BS_ENV_SLOTS && _envCube[active - 1]) {
        return _envCube[active - 1];
    }
    for (int s = 0; s < BS_ENV_SLOTS; s++) {
        if (_envCube[s]) {
            return _envCube[s];
        }
    }
    return _dummyCube;
}

- (id<MTLTexture>)mapTexture:(int)id {
    if (id >= 1 && id < BS_MAX_TEXTURES && _tex[id]) {
        return _tex[id];
    }
    return _whiteTex;
}

- (BOOL)shadowCacheMatchesFrame:(const float *)frame
                     shadowBase:(int)shadowBase
                    shadowCount:(int)shadowCount
                       instBase:(int)instBase
                      instTotal:(int)instTotal
                       sceneRev:(uint32_t)sceneRev
                        meshRev:(uint32_t)meshRev
                         matRev:(uint32_t)matRev
                         texRev:(uint32_t)texRev {
    if (!_shadowCacheValid || _shadowCacheCount != shadowCount ||
        _shadowCacheSceneRevision != sceneRev || _shadowCacheMeshRevision != meshRev ||
        _shadowCacheMaterialRevision != matRev || _shadowCacheTextureRevision != texRev) {
        return NO;
    }
    for (int s = 0; s < shadowCount; s++) {
        const float *sh = frame + shadowBase + s * BS_FRAME_SHADOW_STRIDE;
        for (int k = 0; k < 16; k++) {
            if (sh[BS_SHADOW_VIEW_PROJ + k] != _shadowCacheVP[s * 16 + k]) {
                return NO;
            }
        }
        for (int k = 0; k < 4; k++) {
            if (sh[BS_SHADOW_TEXEL_X + k] != _shadowCacheTexel[s * 4 + k]) {
                return NO;
            }
        }
    }
    int ci = 0;
    for (int i = 0; i < instTotal; i++) {
        const float *inst = frame + instBase + i * BS_FRAME_INSTANCE_STRIDE;
        int cast = inst[BS_INST_CAST_SHADOW] >= 0.5f ? 1 : 0;
        if (cast == 0) {
            continue;
        }
        if (ci >= _shadowCacheCasterCount) {
            return NO;
        }
        if ((int)inst[BS_INST_MESH] != _shadowCacheCasterMesh[ci] ||
            (int)inst[BS_INST_MATERIAL] != _shadowCacheCasterMat[ci] ||
            cast != _shadowCacheCasterFlag[ci]) {
            return NO;
        }
        for (int j = 0; j < 16; j++) {
            if (inst[j] != _shadowCacheModels[ci * 16 + j]) {
                return NO;
            }
        }
        ci++;
    }
    return ci == _shadowCacheCasterCount;
}

- (void)storeShadowCacheForFrame:(const float *)frame
                      shadowBase:(int)shadowBase
                     shadowCount:(int)shadowCount
                        instBase:(int)instBase
                       instTotal:(int)instTotal
                        sceneRev:(uint32_t)sceneRev
                         meshRev:(uint32_t)meshRev
                          matRev:(uint32_t)matRev
                          texRev:(uint32_t)texRev {
    _shadowCacheValid = YES;
    _shadowCacheCount = shadowCount;
    _shadowCacheSceneRevision = sceneRev;
    _shadowCacheMeshRevision = meshRev;
    _shadowCacheMaterialRevision = matRev;
    _shadowCacheTextureRevision = texRev;
    for (int s = 0; s < shadowCount; s++) {
        const float *sh = frame + shadowBase + s * BS_FRAME_SHADOW_STRIDE;
        for (int k = 0; k < 16; k++) {
            _shadowCacheVP[s * 16 + k] = sh[BS_SHADOW_VIEW_PROJ + k];
        }
        for (int k = 0; k < 4; k++) {
            _shadowCacheTexel[s * 4 + k] = sh[BS_SHADOW_TEXEL_X + k];
        }
    }
    int ci = 0;
    for (int i = 0; i < instTotal; i++) {
        const float *inst = frame + instBase + i * BS_FRAME_INSTANCE_STRIDE;
        int cast = inst[BS_INST_CAST_SHADOW] >= 0.5f ? 1 : 0;
        if (cast == 0) {
            continue;
        }
        if (ci >= BS_FRAME_MAX_INSTANCES) {
            break;
        }
        _shadowCacheCasterMesh[ci] = (int)inst[BS_INST_MESH];
        _shadowCacheCasterMat[ci] = (int)inst[BS_INST_MATERIAL];
        _shadowCacheCasterFlag[ci] = cast;
        for (int j = 0; j < 16; j++) {
            _shadowCacheModels[ci * 16 + j] = inst[j];
        }
        ci++;
    }
    _shadowCacheCasterCount = ci;
}

- (BOOL)encodeShadowPassForFrame:(const float *)frame
                           world:(bloodstone_World *)world
                   commandBuffer:(id<MTLCommandBuffer>)cmd
                           error:(NSError **)error {
    const float *sec = frame + BS_HDR_SECTION_TABLE;
    int shadowBase = (int)sec[BS_SEC_SHADOW_OFFSET];
    int shadowCount = (int)sec[BS_SEC_SHADOW_COUNT];
    if (shadowCount < 0) shadowCount = 0;
    if (shadowCount > BS_FRAME_MAX_SHADOWS) shadowCount = BS_FRAME_MAX_SHADOWS;
    if (shadowCount == 0) {
        return YES;
    }
    int instBase = (int)sec[BS_SEC_INSTANCE_OFFSET];
    int instTotal = (int)sec[BS_SEC_INSTANCE_COUNT];
    int matBase = (int)sec[BS_SEC_MATERIAL_OFFSET];
    int matTotal = (int)sec[BS_SEC_MATERIAL_COUNT];
    if (instTotal < 0) instTotal = 0;
    if (instTotal > BS_FRAME_MAX_INSTANCES) instTotal = BS_FRAME_MAX_INSTANCES;
    if (matTotal < 0) matTotal = 0;
    if (matTotal > BS_FRAME_MAX_MATERIALS) matTotal = BS_FRAME_MAX_MATERIALS;

    uint32_t sceneRev = bs_scene_revision(world);
    uint32_t meshRev = bs_mesh_revision(world);
    uint32_t matRev = bs_material_revision(world);
    uint32_t texRev = bs_texture_revision(world);
    if ([self shadowCacheMatchesFrame:frame shadowBase:shadowBase shadowCount:shadowCount instBase:instBase instTotal:instTotal sceneRev:sceneRev meshRev:meshRev matRev:matRev texRev:texRev]) {
        _shadowSkips++;
        return YES;
    }
    _shadowPasses++;
    for (int s = 0; s < shadowCount; s++) {
        const float *sh = frame + shadowBase + s * BS_FRAME_SHADOW_STRIDE;
        id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:_shadowPass[s]];
        if (!enc) {
            if (error) {
                *error = bs_error(BSRendererErrorMetal, @"Could not create the shadow pass encoder.");
            }
            return NO;
        }
        enc.label = @"Shadow";
        MTLViewport vp = { 0.0, 0.0, BS_SHADOW_SIZE, BS_SHADOW_SIZE, 0.0, 1.0 };
        [enc setViewport:vp];
        [enc setRenderPipelineState:_shadowPipeline];
        [enc setDepthStencilState:_depthShadow];
        [enc setDepthBias:2.0 slopeScale:1.5 clamp:0.0];
        [enc setCullMode:MTLCullModeNone];
        [enc setFragmentTexture:_whiteTex atIndex:2];

        simd_float4x4 lightViewProj = bs_mat4_from_cols(sh + BS_SHADOW_VIEW_PROJ);
        int boundMat = -1;
        for (int i = 0; i < instTotal; i++) {
            const float *inst = frame + instBase + i * BS_FRAME_INSTANCE_STRIDE;
            if (inst[BS_INST_CAST_SHADOW] < 0.5f) {
                continue;
            }
            int mesh = (int)inst[BS_INST_MESH];
            if (mesh < 0 || (uint32_t)mesh >= _meshCount) {
                continue;
            }
            if (!_meshVB[mesh] || !_meshIB[mesh]) {
                continue;
            }
            int matIdx = (int)inst[BS_INST_MATERIAL];
            if (matIdx < 0 || matIdx >= matTotal) {
                matIdx = 0;
            }
            const float *M = frame + matBase + matIdx * BS_FRAME_MATERIAL_STRIDE;
            if (matIdx != boundMat) {
                boundMat = matIdx;
                int flags = (int)M[BS_MAT_FLAGS];
                BOOL mask = (flags & BS_MAT_FLAG_ALPHA_MASK) != 0;
                ShadowFragmentUniforms sf;
                sf.u_mask_t = simd_make_float4(mask ? 1.0f : 0.0f, M[BS_MAT_BASE_COLOR + 3], M[BS_MAT_ALPHA_CUTOFF], 0.0f);
                [enc setFragmentBytes:&sf length:sizeof(sf) atIndex:0];
                id<MTLTexture> albedo = _whiteTex;
                if (mask && (flags & BS_MAT_FLAG_MAP_ALBEDO) != 0) {
                    albedo = [self mapTexture:(int)M[BS_MAT_MAP_ALBEDO]];
                }
                [enc setFragmentTexture:albedo atIndex:2];
            }
            ShadowVertexUniforms u;
            u.u_model = bs_mat4_from_cols(inst + BS_INST_MODEL);
            u.u_light_view_proj = lightViewProj;
            u.u_uv_transform = simd_make_float4(M[BS_MAT_UV_TRANSFORM], M[BS_MAT_UV_TRANSFORM + 1],
                                                M[BS_MAT_UV_TRANSFORM + 2], M[BS_MAT_UV_TRANSFORM + 3]);
            [enc setVertexBuffer:_meshVB[mesh] offset:0 atIndex:0];
            [enc setVertexBytes:&u length:sizeof(u) atIndex:1];
            [enc drawIndexedPrimitives:MTLPrimitiveTypeTriangle
                            indexCount:_meshIndexCount[mesh]
                             indexType:MTLIndexTypeUInt32
                           indexBuffer:_meshIB[mesh]
                     indexBufferOffset:0];
        }
        [enc endEncoding];
    }
    [self storeShadowCacheForFrame:frame shadowBase:shadowBase shadowCount:shadowCount instBase:instBase instTotal:instTotal sceneRev:sceneRev meshRev:meshRev matRev:matRev texRev:texRev];
    return YES;
}

- (BOOL)encodeScenePassForFrame:(const float *)frame
                          world:(bloodstone_World *)world
                  passDescriptor:(MTLRenderPassDescriptor *)pass
                  commandBuffer:(id<MTLCommandBuffer>)cmd
                      selection:(int)selection
                          error:(NSError **)error {
    const float *sec = frame + BS_HDR_SECTION_TABLE;
    int lightBase = (int)sec[BS_SEC_LIGHT_OFFSET];
    int lightCount = (int)sec[BS_SEC_LIGHT_COUNT];
    int matBase = (int)sec[BS_SEC_MATERIAL_OFFSET];
    int matTotal = (int)sec[BS_SEC_MATERIAL_COUNT];
    int instBase = (int)sec[BS_SEC_INSTANCE_OFFSET];
    int instanceCount = (int)sec[BS_SEC_INSTANCE_COUNT];
    int shadowBase = (int)sec[BS_SEC_SHADOW_OFFSET];
    int shadowCount = (int)sec[BS_SEC_SHADOW_COUNT];
    int viewMode = (int)frame[BS_HDR_VIEW_MODE];
    float width = frame[BS_HDR_WIDTH];
    float height = frame[BS_HDR_HEIGHT];
    float time = frame[BS_HDR_TIME];
    int opaqueCount = (int)frame[BS_HDR_OPAQUE_COUNT];
    if (lightCount < 0) lightCount = 0;
    if (lightCount > BS_FRAME_MAX_LIGHTS) lightCount = BS_FRAME_MAX_LIGHTS;
    if (matTotal < 0) matTotal = 0;
    if (matTotal > BS_FRAME_MAX_MATERIALS) matTotal = BS_FRAME_MAX_MATERIALS;
    if (instanceCount < 0) instanceCount = 0;
    if (instanceCount > BS_FRAME_MAX_INSTANCES) instanceCount = BS_FRAME_MAX_INSTANCES;
    if (opaqueCount < 0) opaqueCount = 0;
    if (opaqueCount > instanceCount) opaqueCount = instanceCount;
    if (shadowCount < 0) shadowCount = 0;
    if (shadowCount > BS_FRAME_MAX_SHADOWS) shadowCount = BS_FRAME_MAX_SHADOWS;

    simd_float4x4 viewProj = bs_mat4_from_cols(frame + BS_HDR_VIEW_PROJ);

    MainFrameUniforms u;
    memset(&u, 0, sizeof(u));
    u.u_camera_pos_t = simd_make_float4(frame[BS_HDR_CAMERA_POS], frame[BS_HDR_CAMERA_POS + 1], frame[BS_HDR_CAMERA_POS + 2], 0.0f);
    u.u_ambient_sky_t = simd_make_float4(frame[BS_HDR_AMBIENT_SKY], frame[BS_HDR_AMBIENT_SKY + 1], frame[BS_HDR_AMBIENT_SKY + 2], 0.0f);
    u.u_ambient_ground_t = simd_make_float4(frame[BS_HDR_AMBIENT_GROUND], frame[BS_HDR_AMBIENT_GROUND + 1], frame[BS_HDR_AMBIENT_GROUND + 2], 0.0f);
    u.u_ambient_intensity_t = simd_make_float4(frame[BS_HDR_AMBIENT_INTENSITY], 0.0f, 0.0f, 0.0f);
    u.u_shadow_info_t = simd_make_float4((float)shadowCount, (float)viewMode, 0.0f, 0.0f);
    for (int s = 0; s < shadowCount; s++) {
        const float *sh = frame + shadowBase + s * BS_FRAME_SHADOW_STRIDE;
        u.u_shadow_texel_t[s] = simd_make_float4(sh[BS_SHADOW_TEXEL_X], sh[BS_SHADOW_TEXEL_Y],
                                                 sh[BS_SHADOW_NORMAL_BIAS], sh[BS_SHADOW_DEPTH_BIAS]);
        for (int k = 0; k < 4; k++) {
            const float *c = sh + BS_SHADOW_VIEW_PROJ + k * 4;
            u.u_shadow_vp_t[s][k] = simd_make_float4(c[0], c[1], c[2], c[3]);
        }
    }
    int dirCount = 0;
    int pointCount = 0;
    int spotCount = 0;
    int hemiCount = 0;
    for (int li = 0; li < lightCount; li++) {
        const float *L = frame + lightBase + li * BS_FRAME_LIGHT_STRIDE;
        int kind = (int)L[BS_LIGHT_KIND];
        int slot = (int)L[BS_LIGHT_SHADOW_SLOT];
        if (kind == BS_LIGHT_KIND_DIR && dirCount < 4) {
            int k = dirCount++;
            u.u_dir_direction_t[k] = simd_make_float4(L[BS_LIGHT_DIR], L[BS_LIGHT_DIR + 1], L[BS_LIGHT_DIR + 2], (float)(slot + 1));
            u.u_dir_color_t[k] = simd_make_float4(L[BS_LIGHT_COLOR], L[BS_LIGHT_COLOR + 1], L[BS_LIGHT_COLOR + 2], L[BS_LIGHT_INTENSITY]);
        } else if (kind == BS_LIGHT_KIND_POINT && pointCount < 8) {
            int k = pointCount++;
            u.u_point_pos_t[k] = simd_make_float4(L[BS_LIGHT_POS], L[BS_LIGHT_POS + 1], L[BS_LIGHT_POS + 2], 0.0f);
            u.u_point_color_t[k] = simd_make_float4(L[BS_LIGHT_COLOR], L[BS_LIGHT_COLOR + 1], L[BS_LIGHT_COLOR + 2], L[BS_LIGHT_INTENSITY]);
            u.u_point_range_t[k] = simd_make_float4(L[BS_LIGHT_RANGE], 0.0f, 0.0f, 0.0f);
        } else if (kind == BS_LIGHT_KIND_SPOT && spotCount < 8) {
            int k = spotCount++;
            u.u_spot_pos_t[k] = simd_make_float4(L[BS_LIGHT_POS], L[BS_LIGHT_POS + 1], L[BS_LIGHT_POS + 2], 0.0f);
            u.u_spot_dir_t[k] = simd_make_float4(L[BS_LIGHT_DIR], L[BS_LIGHT_DIR + 1], L[BS_LIGHT_DIR + 2], (float)(slot + 1));
            u.u_spot_color_t[k] = simd_make_float4(L[BS_LIGHT_COLOR], L[BS_LIGHT_COLOR + 1], L[BS_LIGHT_COLOR + 2], L[BS_LIGHT_INTENSITY]);
            u.u_spot_params_t[k] = simd_make_float4(L[BS_LIGHT_RANGE], L[BS_LIGHT_INNER_COS], L[BS_LIGHT_OUTER_COS], 0.0f);
        } else if (kind == BS_LIGHT_KIND_HEMI && hemiCount < 2) {
            int k = hemiCount++;
            u.u_hemi_sky_t[k] = simd_make_float4(L[BS_LIGHT_COLOR], L[BS_LIGHT_COLOR + 1], L[BS_LIGHT_COLOR + 2], 0.0f);
            u.u_hemi_ground_t[k] = simd_make_float4(L[BS_LIGHT_DIR], L[BS_LIGHT_DIR + 1], L[BS_LIGHT_DIR + 2], L[BS_LIGHT_INTENSITY]);
        }
    }
    u.u_dir_count_t = simd_make_float4((float)dirCount, 0.0f, 0.0f, 0.0f);
    u.u_point_count_t = simd_make_float4((float)pointCount, 0.0f, 0.0f, 0.0f);
    u.u_spot_count_t = simd_make_float4((float)spotCount, 0.0f, 0.0f, 0.0f);
    u.u_hemi_count_t = simd_make_float4((float)hemiCount, 0.0f, 0.0f, 0.0f);
    u.u_viewport_t = simd_make_float4(width, height, 0.0f, 0.0f);
    u.u_fog_t = simd_make_float4(frame[BS_HDR_FOG], frame[BS_HDR_FOG_DENSITY], frame[BS_HDR_FOG_NEAR], frame[BS_HDR_FOG_FAR]);
    u.u_fog_color_t = simd_make_float4(frame[BS_HDR_FOG_COLOR], frame[BS_HDR_FOG_COLOR + 1], frame[BS_HDR_FOG_COLOR + 2], 0.0f);
    u.u_env_t = simd_make_float4(frame[BS_HDR_ENV_MAP], 0.0f, 0.0f, 0.0f);

    id<MTLTexture> envCube = [self envCubeForFrame:frame];
    id<MTLBuffer> matBuf = nil;
    if (matTotal > 0) {
        matBuf = [_device newBufferWithBytes:frame + matBase
                                      length:(size_t)matTotal * BS_FRAME_MATERIAL_STRIDE * sizeof(float)
                                     options:MTLResourceStorageModeShared];
    }

    id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
    if (!enc) {
        if (error) {
            *error = bs_error(BSRendererErrorMetal, @"Could not create the main pass encoder.");
        }
        return NO;
    }
    enc.label = @"Scene";
    MTLViewport vp = { 0.0, 0.0, (double)width, (double)height, 0.0, 1.0 };
    [enc setViewport:vp];

    // 1. 空（全画面三角形、深度テストなし、深度書き込みなし）
    [enc setRenderPipelineState:_skyPipeline];
    [enc setDepthStencilState:_depthSky];
    [enc setCullMode:MTLCullModeNone];
    float camInfo[20];
    memset(camInfo, 0, sizeof(camInfo));
    bs_camera_info(world, (int32_t)bs_camera_active(world), camInfo, 20);
    SkyFragmentUniforms skyU;
    skyU.u_viewport_t = simd_make_float4(width, height, 0.0f, 0.0f);
    skyU.u_bg_t = simd_make_float4(frame[BS_HDR_BG_MODE], camInfo[0], camInfo[10], height > 0.0f ? width / height : 1.0f);
    skyU.u_bg_color_t = simd_make_float4(frame[BS_HDR_BG_COLOR], frame[BS_HDR_BG_COLOR + 1], frame[BS_HDR_BG_COLOR + 2], 0.0f);
    skyU.u_cam_forward_t = simd_make_float4(camInfo[14], camInfo[15], camInfo[16], 0.0f);
    skyU.u_fog_t = simd_make_float4(frame[BS_HDR_FOG], frame[BS_HDR_FOG_DENSITY], frame[BS_HDR_FOG_FAR], 0.0f);
    skyU.u_fog_color_t = simd_make_float4(frame[BS_HDR_FOG_COLOR], frame[BS_HDR_FOG_COLOR + 1], frame[BS_HDR_FOG_COLOR + 2], 0.0f);
    [enc setFragmentBytes:&skyU length:sizeof(skyU) atIndex:0];
    [enc setFragmentTexture:envCube atIndex:2];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];

    // 2. メイン（不透明 → 透明の順。GLSL の gl_FrontFacing と同じ判定にする）。
    [enc setFrontFacingWinding:MTLWindingCounterClockwise];
    [enc setFragmentTexture:_shadowTexture[0] atIndex:0];
    [enc setFragmentTexture:_shadowTexture[1] atIndex:1];
    [enc setFragmentTexture:envCube atIndex:2];
    [enc setFragmentTexture:_brdfTex atIndex:3];
    [enc setFragmentBytes:&u length:sizeof(u) atIndex:0];
    if (matBuf) {
        [enc setFragmentBuffer:matBuf offset:0 atIndex:2];
    }
    for (int pass = 0; pass < 2; pass++) {
        int from = pass == 0 ? 0 : opaqueCount;
        int to = pass == 0 ? opaqueCount : instanceCount;
        int boundMat = -1;
        for (int i = from; i < to; i++) {
            const float *inst = frame + instBase + i * BS_FRAME_INSTANCE_STRIDE;
            int mesh = (int)inst[BS_INST_MESH];
            if (mesh < 0 || (uint32_t)mesh >= _meshCount || !_meshVB[mesh] || !_meshIB[mesh]) {
                continue;
            }
            int matIdx = (int)inst[BS_INST_MATERIAL];
            if (matIdx < 0 || matIdx >= matTotal) {
                matIdx = 0;
            }
            const float *M = frame + matBase + matIdx * BS_FRAME_MATERIAL_STRIDE;
            int flags = (int)M[BS_MAT_FLAGS];
            BOOL blend = (flags & BS_MAT_FLAG_ALPHA_BLEND) != 0 && (flags & BS_MAT_FLAG_ALPHA_MASK) == 0;
            if (matIdx != boundMat) {
                boundMat = matIdx;
                [enc setRenderPipelineState:(blend ? _mainBlendPipeline : _mainOpaquePipeline)];
                [enc setDepthStencilState:(blend ? _depthBlend : _depthMain)];
                [enc setCullMode:((flags & BS_MAT_FLAG_CULL_BACK) != 0 ? MTLCullModeBack : MTLCullModeNone)];
                [enc setFragmentTexture:[self mapTexture:((flags & BS_MAT_FLAG_MAP_ALBEDO) != 0 ? (int)M[BS_MAT_MAP_ALBEDO] : 0)] atIndex:4];
                [enc setFragmentTexture:[self mapTexture:((flags & BS_MAT_FLAG_MAP_METAL_ROUGH) != 0 ? (int)M[BS_MAT_MAP_METAL_ROUGH] : 0)] atIndex:5];
                [enc setFragmentTexture:[self mapTexture:((flags & BS_MAT_FLAG_MAP_NORMAL) != 0 ? (int)M[BS_MAT_MAP_NORMAL] : 0)] atIndex:6];
                [enc setFragmentTexture:[self mapTexture:((flags & BS_MAT_FLAG_MAP_OCCLUSION) != 0 ? (int)M[BS_MAT_MAP_OCCLUSION] : 0)] atIndex:7];
                [enc setFragmentTexture:[self mapTexture:((flags & BS_MAT_FLAG_MAP_EMISSIVE) != 0 ? (int)M[BS_MAT_MAP_EMISSIVE] : 0)] atIndex:8];
            }
            MainVertexUniforms vu;
            vu.u_model = bs_mat4_from_cols(inst + BS_INST_MODEL);
            vu.u_view_proj = viewProj;
            vu.u_normal_matrix = bs_normal_from_model(inst + BS_INST_MODEL);
            MainInstanceUniforms iu;
            iu.u_base_color_t = simd_make_float4(M[BS_MAT_BASE_COLOR], M[BS_MAT_BASE_COLOR + 1],
                                                 M[BS_MAT_BASE_COLOR + 2], M[BS_MAT_BASE_COLOR + 3]);
            iu.u_emissive_t = simd_make_float4(M[BS_MAT_EMISSIVE], M[BS_MAT_EMISSIVE + 1], M[BS_MAT_EMISSIVE + 2],
                                               M[BS_MAT_EMISSIVE_STRENGTH]);
            iu.u_material_t = simd_make_float4(M[BS_MAT_METALLIC], M[BS_MAT_ROUGHNESS], (float)matIdx, time);
            iu.u_params_t = simd_make_float4(M[BS_MAT_PARAMS], M[BS_MAT_PARAMS + 1],
                                             M[BS_MAT_PARAMS + 2], M[BS_MAT_PARAMS + 3]);
            [enc setVertexBuffer:_meshVB[mesh] offset:0 atIndex:0];
            [enc setVertexBytes:&vu length:sizeof(vu) atIndex:1];
            [enc setFragmentBytes:&iu length:sizeof(iu) atIndex:1];
            [enc drawIndexedPrimitives:MTLPrimitiveTypeTriangle
                            indexCount:_meshIndexCount[mesh]
                             indexType:MTLIndexTypeUInt32
                           indexBuffer:_meshIB[mesh]
                     indexBufferOffset:0];
        }
    }

    // 3. 選択枠線（深度テスト LessEqual、深度書き込みなし）
    if (selection >= 0) {
        float lines[24 * 3];
        if (bs_build_selection_lines(world, selection, lines)) {
            LineVertexUniforms lu;
            lu.u_view_proj = viewProj;
            LineFragmentUniforms lf;
            lf.u_color = simd_make_float4(BS_SELECTION_COLOR[0], BS_SELECTION_COLOR[1], BS_SELECTION_COLOR[2], 1.0f);
            [enc setRenderPipelineState:_linePipeline];
            [enc setDepthStencilState:_depthLine];
            [enc setCullMode:MTLCullModeNone];
            [enc setVertexBytes:lines length:sizeof(lines) atIndex:0];
            [enc setVertexBytes:&lu length:sizeof(lu) atIndex:1];
            [enc setFragmentBytes:&lf length:sizeof(lf) atIndex:0];
            [enc drawPrimitives:MTLPrimitiveTypeLine vertexStart:0 vertexCount:24];
        }
    }
    [enc endEncoding];
    return YES;
}

@end