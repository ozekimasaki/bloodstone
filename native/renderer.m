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
    vd.attributes[5].format = MTLVertexFormatUShort4;
    vd.attributes[5].offset = 0;
    vd.attributes[5].bufferIndex = 3;
    vd.attributes[6].format = MTLVertexFormatFloat4;
    vd.attributes[6].offset = 0;
    vd.attributes[6].bufferIndex = 4;
    vd.layouts[0].stride = 64;
    vd.layouts[0].stepFunction = MTLVertexStepFunctionPerVertex;
    vd.layouts[0].stepRate = 1;
    vd.layouts[3].stride = 8;
    vd.layouts[3].stepFunction = MTLVertexStepFunctionPerVertex;
    vd.layouts[3].stepRate = 1;
    vd.layouts[4].stride = 16;
    vd.layouts[4].stepFunction = MTLVertexStepFunctionPerVertex;
    vd.layouts[4].stepRate = 1;
    return vd;
}

static MTLVertexDescriptor *bs_point_vertex_descriptor(void) {
    MTLVertexDescriptor *vd = [MTLVertexDescriptor vertexDescriptor];
    vd.attributes[0].format = MTLVertexFormatFloat3;
    vd.attributes[0].offset = 0;
    vd.attributes[0].bufferIndex = 0;
    vd.attributes[1].format = MTLVertexFormatFloat;
    vd.attributes[1].offset = 12;
    vd.attributes[1].bufferIndex = 0;
    vd.attributes[2].format = MTLVertexFormatUInt;
    vd.attributes[2].offset = 16;
    vd.attributes[2].bufferIndex = 0;
    vd.layouts[0].stride = 20;
    vd.layouts[0].stepFunction = MTLVertexStepFunctionPerVertex;
    return vd;
}

static MTLVertexDescriptor *bs_line2_vertex_descriptor(void) {
    MTLVertexDescriptor *vd = [MTLVertexDescriptor vertexDescriptor];
    vd.attributes[0].format = MTLVertexFormatFloat3;
    vd.attributes[0].offset = 0;
    vd.attributes[0].bufferIndex = 0;
    vd.attributes[1].format = MTLVertexFormatUInt;
    vd.attributes[1].offset = 12;
    vd.attributes[1].bufferIndex = 0;
    vd.layouts[0].stride = 16;
    vd.layouts[0].stepFunction = MTLVertexStepFunctionPerVertex;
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
    id<MTLRenderPipelineState> _shadowVsmPipeline;
    id<MTLRenderPipelineState> _shadowVsmBatchPipeline;
    id<MTLRenderPipelineState> _blurPipeline;
    id<MTLRenderPipelineState> _mainOpaquePipeline;
    id<MTLRenderPipelineState> _mainBlendPipeline;
    id<MTLRenderPipelineState> _linePipeline;
    id<MTLDepthStencilState> _depthSky;
    id<MTLDepthStencilState> _depthShadow;
    id<MTLDepthStencilState> _depthMain;
    id<MTLDepthStencilState> _depthBlend;
    id<MTLDepthStencilState> _depthLine;
    id<MTLTexture> _shadowTexture[BS_FRAME_MAX_SHADOWS];
    id<MTLTexture> _shadowTextureB[BS_FRAME_MAX_SHADOWS];
    id<MTLTexture> _vsmDummy;
    int _shadowAllocSize[BS_FRAME_MAX_SHADOWS];
    int _shadowAllocType[BS_FRAME_MAX_SHADOWS];
    int _shadowAllocLayers[BS_FRAME_MAX_SHADOWS];
    MTLPixelFormat _colorPixelFormat;
    NSUInteger _sampleCount;

    id<MTLBuffer> _meshVB[32];
    id<MTLBuffer> _meshIB[32];
    uint32_t _meshIndexCount[32];
    uint32_t _meshCount;
    uint32_t _meshRevision;
    BOOL _meshesValid;
    id<MTLBuffer> _meshJointsVB[32];
    id<MTLBuffer> _meshWeightsVB[32];
    int _meshSkinIdx[32];
    int _meshMorphCount[32];
    id<MTLTexture> _morphTex[32];
    id<MTLTexture> _paletteTex[32];
    int _paletteJointCount[32];
    id<MTLBuffer> _dummyJointsBuf;
    id<MTLBuffer> _dummyWeightsBuf;
    id<MTLTexture> _dummyFloatTex;
    uint16_t *_skinJointsStage;
    float *_skinWeightsStage;
    float *_paletteStage;
    float *_morphStage;
    float *_morphRowStage;
    uint32_t _paletteAnimRev;
    uint32_t _paletteSkinRev;
    uint32_t _paletteSceneRev;
    BOOL _paletteValid;
    uint32_t _morphTexRevision;
    uint32_t _morphMeshRevision;
    BOOL _morphTexValid;

    id<MTLTexture> _tex[BS_MAX_TEXTURES];
    id<MTLSamplerState> _texSampler[BS_MAX_TEXTURES];
    id<MTLSamplerState> _defaultSampler;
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
    MTLRenderPassDescriptor *_vsmPass[BS_FRAME_MAX_SHADOWS];
    MTLRenderPassDescriptor *_vsmPassB[BS_FRAME_MAX_SHADOWS];
    BOOL _shadowCacheValid;
    int _shadowCacheCount;
    float _shadowCacheH0;
    float _shadowCacheH1;
    float _shadowCacheH2;
    float _shadowCacheH3;
    uint64_t _shadowPasses;
    uint64_t _shadowSkips;
    uint8_t *_vertexStage;
    uint32_t *_indexStage;

    id<MTLRenderPipelineState> _batchPipeline;
    id<MTLRenderPipelineState> _batchBlendPipeline;
    id<MTLRenderPipelineState> _shadowBatchPipeline;
    id<MTLRenderPipelineState> _spritePipeline;
    id<MTLRenderPipelineState> _pointPipeline;
    id<MTLRenderPipelineState> _line2Pipeline;
    id<MTLRenderPipelineState> _postPipeline1;
    id<MTLRenderPipelineState> _postPipelineN;
    id<MTLBuffer> _batchInstanceBuf;
    struct { int mesh; int mat; int count; int off; int cast; } _batchDescs[BS_MAX_BATCHES];
    int _batchCount;
    id<MTLBuffer> _pointBuf;
    id<MTLBuffer> _line2Buf;
    id<MTLTexture> _sceneTex;
    id<MTLTexture> _sceneResolve;
    id<MTLTexture> _sceneDepth;
    id<MTLTexture> _sceneCopyTex;
    id<MTLTexture> _postTex[2];
    int _postW;
    int _postH;
    id<MTLTexture> _rtColor[BS_MAX_RTS];
    id<MTLTexture> _rtResolve[BS_MAX_RTS];
    id<MTLTexture> _rtDepth[BS_MAX_RTS];
    NSString *_rtSig[BS_MAX_RTS];
    int _rtSamples[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtSky[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtMainOpaque[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtMainBlend[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtBatch[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtBatchBlend[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtSprite[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtPoint[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtLine2[BS_MAX_RTS];
    id<MTLRenderPipelineState> _rtLine[BS_MAX_RTS];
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
    _shadowVsmPipeline = bs_pipeline(device, _library, @"shadow_vertex", @"shadow_vsm_fragment",
                                     MTLPixelFormatRG16Float, mainVD, 1, NO, outError);
    if (!_shadowVsmPipeline) {
        return nil;
    }
    _blurPipeline = bs_pipeline(device, _library, @"post_vertex", @"blur_fragment",
                                MTLPixelFormatRG16Float, nil, 1, NO, outError);
    if (!_blurPipeline) {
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
    MTLVertexDescriptor *batchVD = bs_main_vertex_descriptor();
    MTLVertexDescriptor *pointVD = bs_point_vertex_descriptor();
    MTLVertexDescriptor *line2VD = bs_line2_vertex_descriptor();
    _batchPipeline = bs_pipeline(device, _library, @"batch_vertex", @"main_fragment",
                                 colorFormat, batchVD, sampleCount, NO, outError);
    if (!_batchPipeline) { return nil; }
    _batchBlendPipeline = bs_pipeline(device, _library, @"batch_vertex", @"main_fragment",
                                      colorFormat, batchVD, sampleCount, YES, outError);
    if (!_batchBlendPipeline) { return nil; }
    _shadowBatchPipeline = bs_pipeline(device, _library, @"shadow_batch_vertex", @"shadow_fragment",
                                       MTLPixelFormatInvalid, batchVD, 1, NO, outError);
    if (!_shadowBatchPipeline) { return nil; }
    _shadowVsmBatchPipeline = bs_pipeline(device, _library, @"shadow_batch_vertex", @"shadow_vsm_fragment",
                                          MTLPixelFormatRG16Float, batchVD, 1, NO, outError);
    if (!_shadowVsmBatchPipeline) { return nil; }
    _spritePipeline = bs_pipeline(device, _library, @"sprite_vertex", @"sprite_fragment",
                                  colorFormat, nil, sampleCount, YES, outError);
    if (!_spritePipeline) { return nil; }
    _pointPipeline = bs_pipeline(device, _library, @"point_vertex", @"point_fragment",
                                 colorFormat, pointVD, sampleCount, YES, outError);
    if (!_pointPipeline) { return nil; }
    _line2Pipeline = bs_pipeline(device, _library, @"line2_vertex", @"line2_fragment",
                                 colorFormat, line2VD, sampleCount, NO, outError);
    if (!_line2Pipeline) { return nil; }
    _postPipeline1 = bs_pipeline(device, _library, @"post_vertex", @"post_fragment",
                                 colorFormat, nil, 1, NO, outError);
    if (!_postPipeline1) { return nil; }
    _postPipelineN = bs_pipeline(device, _library, @"post_vertex", @"post_fragment",
                                 colorFormat, nil, sampleCount, NO, outError);
    if (!_postPipelineN) { return nil; }
    _batchInstanceBuf = [device newBufferWithLength:BS_MAX_BATCH_INSTANCES * 16 * sizeof(float)
                                            options:MTLResourceStorageModeShared];
    _pointBuf = [device newBufferWithLength:BS_MAX_POINTS * 5 * sizeof(float) options:MTLResourceStorageModeShared];
    _line2Buf = [device newBufferWithLength:BS_MAX_LINE_VERTS * 4 * sizeof(float) options:MTLResourceStorageModeShared];
    _dummyJointsBuf = [device newBufferWithLength:(NSUInteger)BS_MAX_VERTICES * 4 * sizeof(uint16_t)
                                          options:MTLResourceStorageModeShared];
    _dummyWeightsBuf = [device newBufferWithLength:(NSUInteger)BS_MAX_VERTICES * 4 * sizeof(float)
                                           options:MTLResourceStorageModeShared];
    _skinJointsStage = malloc((size_t)BS_MAX_VERTICES * 4 * sizeof(uint16_t));
    _skinWeightsStage = malloc((size_t)BS_MAX_VERTICES * 4 * sizeof(float));
    _paletteStage = malloc(64 * 16 * sizeof(float));
    _morphStage = malloc((size_t)BS_MAX_VERTICES * 6 * sizeof(float));
    _morphRowStage = malloc((size_t)BS_MAX_VERTICES * 4 * sizeof(float));
    if (!_dummyJointsBuf || !_dummyWeightsBuf || !_skinJointsStage || !_skinWeightsStage ||
        !_paletteStage || !_morphStage || !_morphRowStage) {
        if (outError) {
            *outError = bs_error(BSRendererErrorMetal, @"Could not allocate the skin/morph buffers.");
        }
        return nil;
    }
    memset(_dummyJointsBuf.contents, 0, (size_t)BS_MAX_VERTICES * 4 * sizeof(uint16_t));
    memset(_dummyWeightsBuf.contents, 0, (size_t)BS_MAX_VERTICES * 4 * sizeof(float));
    MTLTextureDescriptor *floatDesc = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA32Float
                                                                                         width:1 height:1 mipmapped:NO];
    floatDesc.usage = MTLTextureUsageShaderRead;
    _dummyFloatTex = [device newTextureWithDescriptor:floatDesc];
    if (!_dummyFloatTex) {
        if (outError) {
            *outError = bs_error(BSRendererErrorMetal, @"Could not create the fallback float texture.");
        }
        return nil;
    }
    float zero4[4] = { 0.0f, 0.0f, 0.0f, 0.0f };
    [_dummyFloatTex replaceRegion:MTLRegionMake2D(0, 0, 1, 1) mipmapLevel:0 withBytes:zero4 bytesPerRow:16];
    for (int i = 0; i < 32; i++) {
        _meshSkinIdx[i] = -1;
        _meshMorphCount[i] = 0;
    }
    _batchCount = 0;
    _postW = 0;
    _postH = 0;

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

    MTLSamplerDescriptor *sd = [MTLSamplerDescriptor new];
    sd.minFilter = MTLSamplerMinMagFilterLinear;
    sd.magFilter = MTLSamplerMinMagFilterLinear;
    sd.mipFilter = MTLSamplerMipFilterLinear;
    sd.sAddressMode = MTLSamplerAddressModeRepeat;
    sd.tAddressMode = MTLSamplerAddressModeRepeat;
    _defaultSampler = [device newSamplerStateWithDescriptor:sd];
    _whiteTex = bs_white_texture(device);
    _dummyCube = bs_dummy_cube(device);
    if (!_whiteTex || !_dummyCube) {
        if (outError) {
            *outError = bs_error(BSRendererErrorMetal, @"Could not create the fallback textures.");
        }
        return nil;
    }

    for (int s = 0; s < BS_FRAME_MAX_SHADOWS; s++) {
        _shadowTexture[s] = nil;
        _shadowAllocSize[s] = 0;
        _shadowAllocLayers[s] = 0;
        _shadowPass[s] = [MTLRenderPassDescriptor renderPassDescriptor];
        _shadowPass[s].depthAttachment.loadAction = MTLLoadActionClear;
        _shadowPass[s].depthAttachment.clearDepth = 1.0;
        _shadowPass[s].depthAttachment.storeAction = MTLStoreActionStore;
    }
    [self ensureShadowSlot:0 type:0];
    {
        MTLTextureDescriptor *vd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRG16Float width:1 height:1 mipmapped:NO];
        vd.textureType = MTLTextureType2DArray;
        vd.arrayLength = 1;
        vd.storageMode = MTLStorageModePrivate;
        vd.usage = MTLTextureUsageShaderRead;
        _vsmDummy = [_device newTextureWithDescriptor:vd];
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
    free(_skinJointsStage);
    free(_skinWeightsStage);
    free(_paletteStage);
    free(_morphStage);
    free(_morphRowStage);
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
        _meshJointsVB[i] = nil;
        _meshWeightsVB[i] = nil;
        _meshSkinIdx[i] = -1;
        _meshMorphCount[i] = 0;
        _morphTex[i] = nil;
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
        _meshSkinIdx[i] = bs_mesh_skin(world, (int32_t)i);
        _meshMorphCount[i] = bs_mesh_morph_count(world, (int32_t)i);
        if (_meshSkinIdx[i] >= 0 &&
            bs_mesh_skin_read(world, (int32_t)i, _skinJointsStage, (size_t)vertexCount * 4,
                              _skinWeightsStage, (size_t)vertexCount * 4) == 0) {
            _meshJointsVB[i] = [_device newBufferWithBytes:_skinJointsStage
                                                    length:(size_t)vertexCount * 4 * sizeof(uint16_t)
                                                   options:MTLResourceStorageModeShared];
            _meshWeightsVB[i] = [_device newBufferWithBytes:_skinWeightsStage
                                                     length:(size_t)vertexCount * 4 * sizeof(float)
                                                    options:MTLResourceStorageModeShared];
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
        float sp[4] = { 0.0f, 0.0f, 1.0f, 5.0f };
        if (_tex[idx] && bs_texture_sampler_info(world, idx, sp, 4) == 0) {
            MTLSamplerDescriptor *td = [MTLSamplerDescriptor new];
            td.magFilter = sp[2] > 0.5f ? MTLSamplerMinMagFilterLinear : MTLSamplerMinMagFilterNearest;
            int mf = (int)sp[3];
            td.minFilter = (mf == 0 || mf == 2 || mf == 4) ? MTLSamplerMinMagFilterNearest : MTLSamplerMinMagFilterLinear;
            td.mipFilter = (mf <= 1) ? MTLSamplerMipFilterNotMipmapped : ((mf == 2 || mf == 3) ? MTLSamplerMipFilterNearest : MTLSamplerMipFilterLinear);
            const MTLSamplerAddressMode modes[3] = { MTLSamplerAddressModeRepeat, MTLSamplerAddressModeClampToEdge, MTLSamplerAddressModeMirrorRepeat };
            td.sAddressMode = modes[(int)sp[0]];
            td.tAddressMode = modes[(int)sp[1]];
            _texSampler[idx] = [_device newSamplerStateWithDescriptor:td];
        } else {
            _texSampler[idx] = nil;
        }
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

- (id<MTLSamplerState>)mapSampler:(int)id {
    if (id > 0 && id < BS_MAX_TEXTURES && _texSampler[id]) {
        return _texSampler[id];
    }
    return _defaultSampler;
}

- (id<MTLTexture>)mapTexture:(int)id {
    if (id >= 1 && id < BS_MAX_TEXTURES && _tex[id]) {
        return _tex[id];
    }
    return _whiteTex;
}

- (void)syncSkinMorphWithWorld:(bloodstone_World *)world {
    uint32_t animRev = bs_anim_revision(world);
    uint32_t skinRev = bs_skin_revision(world);
    uint32_t sceneRev = bs_scene_revision(world);
    if (!_paletteValid || animRev != _paletteAnimRev || skinRev != _paletteSkinRev || sceneRev != _paletteSceneRev) {
        _paletteAnimRev = animRev;
        _paletteSkinRev = skinRev;
        _paletteSceneRev = sceneRev;
        _paletteValid = YES;
        uint32_t skinCount = bs_skin_count(world);
        for (uint32_t s = 0; s < 32; s++) {
            float info[4];
            if (s >= skinCount || bs_skin_info(world, (int32_t)s, info, 4) != 0 || info[0] < 0.5f) {
                _paletteTex[s] = nil;
                _paletteJointCount[s] = 0;
                continue;
            }
            uint32_t jc = (uint32_t)info[1];
            if (jc == 0 || jc > 64 || bs_skin_palette(world, (int32_t)s, _paletteStage, (size_t)jc * 16) != 0) {
                _paletteTex[s] = nil;
                _paletteJointCount[s] = 0;
                continue;
            }
            if (!_paletteTex[s] || _paletteJointCount[s] != (int)jc) {
                MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA32Float
                                                                                             width:jc * 4 height:1 mipmapped:NO];
                d.usage = MTLTextureUsageShaderRead;
                _paletteTex[s] = [_device newTextureWithDescriptor:d];
                _paletteJointCount[s] = (int)jc;
            }
            if (_paletteTex[s]) {
                [_paletteTex[s] replaceRegion:MTLRegionMake2D(0, 0, jc * 4, 1)
                                  mipmapLevel:0
                                    withBytes:_paletteStage
                                bytesPerRow:(NSUInteger)jc * 4 * 16];
            }
        }
    }
    uint32_t morphRev = bs_morph_revision(world);
    uint32_t meshRev = bs_mesh_revision(world);
    if (_morphTexValid && morphRev == _morphTexRevision && meshRev == _morphMeshRevision) {
        return;
    }
    _morphTexRevision = morphRev;
    _morphMeshRevision = meshRev;
    _morphTexValid = YES;
    for (uint32_t m = 0; m < 32; m++) {
        _morphTex[m] = nil;
        if (m >= _meshCount || _meshMorphCount[m] <= 0) {
            continue;
        }
        float info[8];
        if (bs_mesh_info(world, (int32_t)m, info, 8) != 0) {
            continue;
        }
        uint32_t vc = (uint32_t)info[0];
        int cnt = _meshMorphCount[m];
        if (vc == 0 || vc > (uint32_t)BS_MAX_VERTICES || cnt > 8) {
            continue;
        }
        BOOL ok = YES;
        for (int t = 0; t < cnt; t++) {
            int target = bs_mesh_morph_target(world, (int32_t)m, (uint32_t)t);
            float minfo[4];
            if (target < 0 || bs_morph_info(world, target, minfo, 4) != 0 || (uint32_t)minfo[2] != vc ||
                bs_morph_read(world, target, _morphStage + (size_t)t * vc * 6, (size_t)vc * 6) != 0) {
                ok = NO;
                break;
            }
        }
        if (!ok) {
            continue;
        }
        MTLTextureDescriptor *d = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA32Float
                                                                                     width:vc height:(NSUInteger)cnt * 2 mipmapped:NO];
        d.usage = MTLTextureUsageShaderRead;
        id<MTLTexture> tex = [_device newTextureWithDescriptor:d];
        if (!tex) {
            continue;
        }
        for (int t = 0; t < cnt; t++) {
            const float *src = _morphStage + (size_t)t * vc * 6;
            for (uint32_t v = 0; v < vc; v++) {
                _morphRowStage[v * 4] = src[v * 6];
                _morphRowStage[v * 4 + 1] = src[v * 6 + 1];
                _morphRowStage[v * 4 + 2] = src[v * 6 + 2];
                _morphRowStage[v * 4 + 3] = 0.0f;
            }
            [tex replaceRegion:MTLRegionMake2D(0, (NSUInteger)t * 2, vc, 1)
                   mipmapLevel:0 withBytes:_morphRowStage bytesPerRow:(NSUInteger)vc * 16];
            for (uint32_t v = 0; v < vc; v++) {
                _morphRowStage[v * 4] = src[v * 6 + 3];
                _morphRowStage[v * 4 + 1] = src[v * 6 + 4];
                _morphRowStage[v * 4 + 2] = src[v * 6 + 5];
                _morphRowStage[v * 4 + 3] = 0.0f;
            }
            [tex replaceRegion:MTLRegionMake2D(0, (NSUInteger)t * 2 + 1, vc, 1)
                   mipmapLevel:0 withBytes:_morphRowStage bytesPerRow:(NSUInteger)vc * 16];
        }
        _morphTex[m] = tex;
    }
}

- (void)bindSkinMorphInEncoder:(id<MTLRenderCommandEncoder>)enc
                          inst:(const float *)inst
                         world:(bloodstone_World *)world
                          mesh:(int)mesh
                       skinOut:(int *)skinOut
                 morphCountOut:(int *)morphCountOut
                    weightsOut:(float *)weightsOut {
    int skin = (int)inst[BS_INST_SKIN] - 1;
    int morphMesh = (int)inst[BS_INST_MORPH_MESH] - 1;
    int ent = (int)inst[BS_INST_ENTITY];
    *skinOut = 0;
    *morphCountOut = 0;
    for (int j = 0; j < 8; j++) {
        weightsOut[j] = 0.0f;
    }
    if (skin >= 0 && skin < 32 && _paletteTex[skin] && _meshJointsVB[mesh] && _meshWeightsVB[mesh]) {
        *skinOut = 1;
        [enc setVertexBuffer:_meshJointsVB[mesh] offset:0 atIndex:3];
        [enc setVertexBuffer:_meshWeightsVB[mesh] offset:0 atIndex:4];
        [enc setVertexTexture:_paletteTex[skin] atIndex:9];
    } else {
        [enc setVertexBuffer:_dummyJointsBuf offset:0 atIndex:3];
        [enc setVertexBuffer:_dummyWeightsBuf offset:0 atIndex:4];
        [enc setVertexTexture:_dummyFloatTex atIndex:9];
    }
    if (morphMesh >= 0 && morphMesh < 32 && _morphTex[morphMesh] && _meshMorphCount[morphMesh] > 0) {
        *morphCountOut = _meshMorphCount[morphMesh];
        if (ent >= 0) {
            bs_entity_morph_weights(world, ent, weightsOut, 8);
        }
        [enc setVertexTexture:_morphTex[morphMesh] atIndex:10];
    } else {
        [enc setVertexTexture:_dummyFloatTex atIndex:10];
    }
}

- (void)bindDummySkinMorphInEncoder:(id<MTLRenderCommandEncoder>)enc {
    [enc setVertexBuffer:_dummyJointsBuf offset:0 atIndex:3];
    [enc setVertexBuffer:_dummyWeightsBuf offset:0 atIndex:4];
    [enc setVertexTexture:_dummyFloatTex atIndex:9];
    [enc setVertexTexture:_dummyFloatTex atIndex:10];
}

- (BOOL)shadowCacheMatchesFrame:(const float *)frame shadowCount:(int)shadowCount {
    return _shadowCacheValid && _shadowCacheCount == shadowCount &&
        frame[87] == _shadowCacheH0 && frame[88] == _shadowCacheH1 &&
        frame[89] == _shadowCacheH2 && frame[90] == _shadowCacheH3;
}

- (void)storeShadowCacheForFrame:(const float *)frame shadowCount:(int)shadowCount {
    _shadowCacheValid = YES;
    _shadowCacheCount = shadowCount;
    _shadowCacheH0 = frame[87];
    _shadowCacheH1 = frame[88];
    _shadowCacheH2 = frame[89];
    _shadowCacheH3 = frame[90];
}

- (void)bindVsmTextures:(id<MTLRenderCommandEncoder>)enc {
    for (int s = 0; s < BS_FRAME_MAX_SHADOWS; s++) {
        id<MTLTexture> t = (_shadowAllocType[s] == 3 && _shadowTexture[s]) ? _shadowTexture[s] : _vsmDummy;
        [enc setFragmentTexture:t atIndex:(NSUInteger)(13 + s)];
    }
}

- (void)ensureShadowSlot:(int)s type:(int)type {
    int size = type == 1 ? BS_POINT_SHADOW_SIZE : BS_SHADOW_SIZE;
    int layers = type == 1 ? BS_SHADOW_FACES : (type == 2 ? BS_CSM_FACES : 1);
    if (_shadowTexture[s] && _shadowAllocSize[s] == size && _shadowAllocLayers[s] == layers && _shadowAllocType[s] == type) {
        return;
    }
    if (type == 3) {
        MTLTextureDescriptor *desc =
            [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRG16Float
                                                               width:(NSUInteger)size
                                                              height:(NSUInteger)size
                                                           mipmapped:NO];
        desc.textureType = MTLTextureType2DArray;
        desc.arrayLength = (NSUInteger)layers;
        desc.storageMode = MTLStorageModePrivate;
        desc.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
        _shadowTexture[s] = [_device newTextureWithDescriptor:desc];
        _shadowTextureB[s] = [_device newTextureWithDescriptor:desc];
        _vsmPass[s] = [MTLRenderPassDescriptor renderPassDescriptor];
        _vsmPass[s].colorAttachments[0].texture = _shadowTexture[s];
        _vsmPass[s].colorAttachments[0].loadAction = MTLLoadActionClear;
        _vsmPass[s].colorAttachments[0].clearColor = MTLClearColorMake(1.0, 1.0, 0.0, 1.0);
        _vsmPass[s].colorAttachments[0].storeAction = MTLStoreActionStore;
        _vsmPassB[s] = [MTLRenderPassDescriptor renderPassDescriptor];
        _vsmPassB[s].colorAttachments[0].texture = _shadowTextureB[s];
        _vsmPassB[s].colorAttachments[0].loadAction = MTLLoadActionDontCare;
        _vsmPassB[s].colorAttachments[0].storeAction = MTLStoreActionStore;
    } else {
        MTLTextureDescriptor *desc =
            [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatDepth32Float
                                                               width:(NSUInteger)size
                                                              height:(NSUInteger)size
                                                           mipmapped:NO];
        desc.textureType = MTLTextureType2DArray;
        desc.arrayLength = (NSUInteger)layers;
        desc.storageMode = MTLStorageModePrivate;
        desc.usage = MTLTextureUsageRenderTarget;
        _shadowTexture[s] = [_device newTextureWithDescriptor:desc];
    }
    _shadowAllocSize[s] = size;
    _shadowAllocLayers[s] = layers;
    _shadowAllocType[s] = type;
    _shadowCacheValid = NO;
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
    uint32_t instRev = bs_instancer_revision(world);
    uint32_t skinRev = bs_skin_revision(world);
    uint32_t animRev = bs_anim_revision(world);
    uint32_t morphRev = bs_morph_revision(world);
    [self syncSkinMorphWithWorld:world];
    [self syncBatchesWithFrame:frame];
    if ([self shadowCacheMatchesFrame:frame shadowCount:shadowCount]) {
        _shadowSkips++;
        return YES;
    }
    _shadowPasses++;
    for (int s = 0; s < shadowCount; s++) {
        const float *sh = frame + shadowBase + s * BS_FRAME_SHADOW_STRIDE;
        int stype = (int)sh[BS_SHADOW_TYPE];
        int faces = stype == 1 ? BS_SHADOW_FACES : (stype == 2 ? BS_CSM_FACES : 1);
        int ssize = stype == 1 ? BS_POINT_SHADOW_SIZE : BS_SHADOW_SIZE;
        int isVsm = stype == 3;
        [self ensureShadowSlot:s type:stype];
        for (int f = 0; f < faces; f++) {
        MTLRenderPassDescriptor *pass;
        if (isVsm) {
            _vsmPass[s].colorAttachments[0].texture = _shadowTexture[s];
            _vsmPass[s].colorAttachments[0].slice = (NSUInteger)f;
            _vsmPass[s].renderTargetWidth = (NSUInteger)ssize;
            _vsmPass[s].renderTargetHeight = (NSUInteger)ssize;
            _vsmPass[s].renderTargetArrayLength = 1;
            pass = _vsmPass[s];
        } else {
            _shadowPass[s].depthAttachment.texture = _shadowTexture[s];
            _shadowPass[s].depthAttachment.slice = (NSUInteger)f;
            _shadowPass[s].renderTargetWidth = (NSUInteger)ssize;
            _shadowPass[s].renderTargetHeight = (NSUInteger)ssize;
            _shadowPass[s].renderTargetArrayLength = 1;
            pass = _shadowPass[s];
        }
        id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
        if (!enc) {
            if (error) {
                *error = bs_error(BSRendererErrorMetal, @"Could not create the shadow pass encoder.");
            }
            return NO;
        }
        enc.label = @"Shadow";
        MTLViewport vp = { 0.0, 0.0, (double)ssize, (double)ssize, 0.0, 1.0 };
        [enc setViewport:vp];
        [enc setRenderPipelineState:isVsm ? _shadowVsmPipeline : _shadowPipeline];
        if (!isVsm) {
            [enc setDepthStencilState:_depthShadow];
            [enc setDepthBias:2.0 slopeScale:1.5 clamp:0.0];
        }
        [enc setCullMode:MTLCullModeNone];
        [enc setFragmentTexture:_whiteTex atIndex:2];

        simd_float4x4 lightViewProj = bs_mat4_from_cols(sh + BS_SHADOW_VIEW_PROJ + f * 16);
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
                [enc setFragmentSamplerState:[self mapSampler:mask && (flags & BS_MAT_FLAG_MAP_ALBEDO) != 0 ? (int)M[BS_MAT_MAP_ALBEDO] : 0] atIndex:0];
            }
            ShadowVertexUniforms u;
            u.u_model = bs_mat4_from_cols(inst + BS_INST_MODEL);
            u.u_light_view_proj = lightViewProj;
            u.u_uv_transform = simd_make_float4(M[BS_MAT_UV_TRANSFORM], M[BS_MAT_UV_TRANSFORM + 1],
                                                M[BS_MAT_UV_TRANSFORM + 2], M[BS_MAT_UV_TRANSFORM + 3]);
            u.u_uv_rotation = simd_make_float4(M[28], M[29], M[30], M[31]);
            int skinFlag = 0, morphCount = 0;
            float morphWeights[8];
            [self bindSkinMorphInEncoder:enc inst:inst world:world mesh:mesh
                                 skinOut:&skinFlag morphCountOut:&morphCount weightsOut:morphWeights];
            u.u_skin = skinFlag;
            u.u_morph_count = morphCount;
            for (int j = 0; j < 8; j++) {
                u.u_morph_weights[j] = morphWeights[j];
            }
            [enc setVertexBuffer:_meshVB[mesh] offset:0 atIndex:0];
            [enc setVertexBytes:&u length:sizeof(u) atIndex:1];
            [enc drawIndexedPrimitives:MTLPrimitiveTypeTriangle
                            indexCount:_meshIndexCount[mesh]
                             indexType:MTLIndexTypeUInt32
                           indexBuffer:_meshIB[mesh]
                     indexBufferOffset:0];
        }
        [self bindDummySkinMorphInEncoder:enc];
        for (int bi = 0; bi < _batchCount; bi++) {
            if (!_batchDescs[bi].cast) continue;
            int bmesh = _batchDescs[bi].mesh;
            if (bmesh < 0 || (uint32_t)bmesh >= _meshCount || !_meshVB[bmesh] || !_meshIB[bmesh]) continue;
            int bmat = _batchDescs[bi].mat;
            if (bmat < 0 || bmat >= matTotal) bmat = 0;
            const float *BM = frame + matBase + bmat * BS_FRAME_MATERIAL_STRIDE;
            int bflags = (int)BM[BS_MAT_FLAGS];
            ShadowFragmentUniforms bsf;
            bsf.u_mask_t = simd_make_float4((bflags & BS_MAT_FLAG_ALPHA_MASK) ? 1.0f : 0.0f,
                                            BM[BS_MAT_BASE_COLOR + 3], BM[BS_MAT_ALPHA_CUTOFF], 0.0f);
            [enc setFragmentBytes:&bsf length:sizeof(bsf) atIndex:0];
            id<MTLTexture> balbedo = _whiteTex;
            if ((bflags & BS_MAT_FLAG_ALPHA_MASK) && (bflags & BS_MAT_FLAG_MAP_ALBEDO)) {
                balbedo = [self mapTexture:(int)BM[BS_MAT_MAP_ALBEDO]];
            }
            [enc setFragmentTexture:balbedo atIndex:2];
            [enc setFragmentSamplerState:[self mapSampler:(bflags & BS_MAT_FLAG_ALPHA_MASK) && (bflags & BS_MAT_FLAG_MAP_ALBEDO) ? (int)BM[BS_MAT_MAP_ALBEDO] : 0] atIndex:0];
            ShadowVertexUniforms bsu;
            bsu.u_model = bs_mat4_from_cols(frame + instBase);
            bsu.u_light_view_proj = lightViewProj;
            bsu.u_uv_transform = simd_make_float4(BM[BS_MAT_UV_TRANSFORM], BM[BS_MAT_UV_TRANSFORM + 1],
                                                  BM[BS_MAT_UV_TRANSFORM + 2], BM[BS_MAT_UV_TRANSFORM + 3]);
            bsu.u_uv_rotation = simd_make_float4(BM[28], BM[29], BM[30], BM[31]);
            bsu.u_skin = 0;
            bsu.u_morph_count = 0;
            for (int j = 0; j < 8; j++) {
                bsu.u_morph_weights[j] = 0.0f;
            }
            [enc setRenderPipelineState:isVsm ? _shadowVsmBatchPipeline : _shadowBatchPipeline];
            [enc setVertexBuffer:_meshVB[bmesh] offset:0 atIndex:0];
            [enc setVertexBuffer:_batchInstanceBuf offset:(NSUInteger)(_batchDescs[bi].off * 16 * sizeof(float)) atIndex:2];
            [enc setVertexBytes:&bsu length:sizeof(bsu) atIndex:1];
            [enc drawIndexedPrimitives:MTLPrimitiveTypeTriangle
                            indexCount:_meshIndexCount[bmesh]
                             indexType:MTLIndexTypeUInt32
                           indexBuffer:_meshIB[bmesh]
                     indexBufferOffset:0
                        instanceCount:(NSUInteger)_batchDescs[bi].count];
        }
        [enc endEncoding];
        }
        if (isVsm) {
            float texel = 1.0f / (float)ssize;
            for (int pass_i = 0; pass_i < 2; pass_i++) {
                MTLRenderPassDescriptor *bp = pass_i == 0 ? _vsmPassB[s] : _vsmPass[s];
                bp.colorAttachments[0].texture = pass_i == 0 ? _shadowTextureB[s] : _shadowTexture[s];
                bp.colorAttachments[0].slice = 0;
                bp.renderTargetWidth = (NSUInteger)ssize;
                bp.renderTargetHeight = (NSUInteger)ssize;
                bp.renderTargetArrayLength = 1;
                id<MTLRenderCommandEncoder> be = [cmd renderCommandEncoderWithDescriptor:bp];
                MTLViewport bvp = { 0.0, 0.0, (double)ssize, (double)ssize, 0.0, 1.0 };
                [be setViewport:bvp];
                [be setRenderPipelineState:_blurPipeline];
                BlurUniforms bu;
                bu.u_dir_texel = simd_make_float4(pass_i == 0 ? 1.0f : 0.0f, pass_i == 0 ? 0.0f : 1.0f, texel, texel);
                bu.u_layer = simd_make_float4(0.0f, 0.0f, 0.0f, 0.0f);
                [be setFragmentBytes:&bu length:sizeof(bu) atIndex:0];
                [be setFragmentTexture:pass_i == 0 ? _shadowTexture[s] : _shadowTextureB[s] atIndex:0];
                [be drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
                [be endEncoding];
            }
        }
    }
    [self storeShadowCacheForFrame:frame shadowCount:shadowCount];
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
    [self syncSkinMorphWithWorld:world];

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
        int stype = (int)sh[BS_SHADOW_TYPE];
        int faces = stype == 1 ? BS_SHADOW_FACES : (stype == 2 ? BS_CSM_FACES : 1);
        u.u_shadow_meta_t[s] = simd_make_float4((float)stype, sh[BS_SHADOW_POS_X], sh[BS_SHADOW_POS_Y], sh[BS_SHADOW_POS_Z]);
        for (int f = 0; f < faces; f++) {
            for (int k = 0; k < 4; k++) {
                const float *c = sh + BS_SHADOW_VIEW_PROJ + f * 16 + k * 4;
                u.u_shadow_vp_t[s][f][k] = simd_make_float4(c[0], c[1], c[2], c[3]);
            }
        }
        if (stype == 2) {
            u.u_csm_splits_t = simd_make_float4(sh[BS_SHADOW_POS_X], sh[BS_SHADOW_POS_Y], sh[BS_SHADOW_POS_Z], sh[BS_SHADOW_RANGE]);
        }
    }
    {
        float csmCam[20];
        memset(csmCam, 0, sizeof(csmCam));
        bs_camera_info(world, (int32_t)bs_camera_active(world), csmCam, 20);
        u.u_csm_cam_fwd_t = simd_make_float4(csmCam[14], csmCam[15], csmCam[16], 0.0f);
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
            u.u_point_range_t[k] = simd_make_float4(L[BS_LIGHT_RANGE], (float)(slot + 1), 0.0f, 0.0f);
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
    if (frame[BS_HDR_PROBE_COUNT] > 0.0f) {
        const float *pb = frame + (int)frame[BS_HDR_PROBE_OFFSET];
        u.u_probe_active_t = simd_make_float4(1.0f, 0.0f, 0.0f, 0.0f);
        for (int i = 0; i < 9; i++) {
            const float *c = pb + 1 + i * 3;
            u.u_probe_sh_t[i] = simd_make_float4(c[0], c[1], c[2], 0.0f);
        }
    }

    id<MTLTexture> envCube = [self envCubeForFrame:frame];
    id<MTLBuffer> matBuf = nil;
    if (matTotal > 0) {
        matBuf = [_device newBufferWithBytes:frame + matBase
                                      length:(size_t)matTotal * BS_FRAME_MATERIAL_STRIDE * sizeof(float)
                                     options:MTLResourceStorageModeShared];
    }

    int postCount = (int)frame[BS_HDR_POST_COUNT];
    int postBase = (int)frame[BS_HDR_POST_OFFSET];
    if (postCount < 0) postCount = 0;
    if (postCount > BS_MAX_POST) postCount = BS_MAX_POST;
    BOOL postActive = postCount > 0 && viewMode == 0;
    int camRt = (int)bs_camera_target(world, (int32_t)bs_camera_active(world));
    float rtInfo[8];
    BOOL rtMode = NO;
    int rtFormat = 0, rtSamples = 1;
    if (camRt >= 0 && bs_rendertarget_info(world, camRt, rtInfo, 8) == 0) {
        if (![self ensureRtSlot:camRt info:rtInfo error:error]) return NO;
        rtMode = YES;
        rtFormat = (int)rtInfo[4];
        rtSamples = (int)rtInfo[3];
    }
    BOOL rtFloat = rtMode && rtFormat > 0;
    int transCount = (int)frame[92];
    if (transCount < 0) transCount = 0;
    if (opaqueCount + transCount > instanceCount) transCount = instanceCount - opaqueCount;
    BOOL hasTrans = transCount > 0 && viewMode == 0;
    float linearOut = (postActive || rtFloat || hasTrans) ? 1.0f : 0.0f;
    u.u_linear_out = simd_make_float4(linearOut, 0, 0, 0);
    id<MTLTexture> origColor = pass.colorAttachments[0].texture;
    id<MTLTexture> origDepth = pass.depthAttachment.texture;
    if (rtMode) {
        pass.colorAttachments[0].texture = _rtColor[camRt];
        pass.colorAttachments[0].resolveTexture = rtSamples > 1 ? _rtResolve[camRt] : nil;
        pass.colorAttachments[0].loadAction = MTLLoadActionClear;
        pass.colorAttachments[0].storeAction = rtSamples > 1 ? MTLStoreActionMultisampleResolve : MTLStoreActionStore;
        pass.depthAttachment.texture = _rtDepth[camRt];
        pass.depthAttachment.loadAction = MTLLoadActionClear;
        pass.depthAttachment.storeAction = MTLStoreActionDontCare;
    } else if (postActive || hasTrans) {
        [self ensurePostTargetsWithWidth:(int)width height:(int)height];
        pass.colorAttachments[0].texture = _sceneTex;
        pass.colorAttachments[0].resolveTexture = _sceneResolve;
        pass.colorAttachments[0].loadAction = MTLLoadActionClear;
        pass.colorAttachments[0].storeAction = hasTrans ? MTLStoreActionStoreAndMultisampleResolve : MTLStoreActionMultisampleResolve;
        pass.depthAttachment.texture = _sceneDepth;
        pass.depthAttachment.loadAction = MTLLoadActionClear;
        pass.depthAttachment.storeAction = MTLStoreActionStore;
    }
    id<MTLRenderCommandEncoder> enc = [cmd renderCommandEncoderWithDescriptor:pass];
    if (!enc) {
        if (error) {
            *error = bs_error(BSRendererErrorMetal, @"Could not create the main pass encoder.");
        }
        return NO;
    }
    enc.label = @"Scene";
    double sceneW = rtMode ? rtInfo[1] : width;
    double sceneH = rtMode ? rtInfo[2] : height;
    u.u_viewport_t = simd_make_float4((float)sceneW, (float)sceneH, 0.0f, 0.0f);
    MTLViewport vp = { 0.0, 0.0, sceneW, sceneH, 0.0, 1.0 };
    [enc setViewport:vp];
    id<MTLRenderPipelineState> svSky = _skyPipeline, svMO = _mainOpaquePipeline, svMB = _mainBlendPipeline,
        svB = _batchPipeline, svBB = _batchBlendPipeline, svSp = _spritePipeline, svPt = _pointPipeline,
        svL2 = _line2Pipeline, svL = _linePipeline;
    if (rtMode) {
        _skyPipeline = _rtSky[camRt];
        _mainOpaquePipeline = _rtMainOpaque[camRt];
        _mainBlendPipeline = _rtMainBlend[camRt];
        _batchPipeline = _rtBatch[camRt];
        _batchBlendPipeline = _rtBatchBlend[camRt];
        _spritePipeline = _rtSprite[camRt];
        _pointPipeline = _rtPoint[camRt];
        _line2Pipeline = _rtLine2[camRt];
        _linePipeline = _rtLine[camRt];
    }

    // 1. 空（全画面三角形、深度テストなし、深度書き込みなし）
    [enc setRenderPipelineState:_skyPipeline];
    [enc setDepthStencilState:_depthSky];
    [enc setCullMode:MTLCullModeNone];
    float camInfo[20];
    memset(camInfo, 0, sizeof(camInfo));
    bs_camera_info(world, (int32_t)bs_camera_active(world), camInfo, 20);
    SkyFragmentUniforms skyU;
    skyU.u_viewport_t = simd_make_float4(sceneW, sceneH, 0.0f, 0.0f);
    skyU.u_linear_out = simd_make_float4(linearOut, 0, 0, 0);
    skyU.u_bg_t = simd_make_float4(frame[BS_HDR_BG_MODE], camInfo[0], camInfo[10], sceneH > 0.0 ? sceneW / sceneH : 1.0f);
    skyU.u_bg_color_t = simd_make_float4(frame[BS_HDR_BG_COLOR], frame[BS_HDR_BG_COLOR + 1], frame[BS_HDR_BG_COLOR + 2], 0.0f);
    skyU.u_cam_forward_t = simd_make_float4(camInfo[14], camInfo[15], camInfo[16], 0.0f);
    skyU.u_fog_t = simd_make_float4(frame[BS_HDR_FOG], frame[BS_HDR_FOG_DENSITY], frame[BS_HDR_FOG_FAR], 0.0f);
    skyU.u_fog_color_t = simd_make_float4(frame[BS_HDR_FOG_COLOR], frame[BS_HDR_FOG_COLOR + 1], frame[BS_HDR_FOG_COLOR + 2], 0.0f);
    [enc setFragmentBytes:&skyU length:sizeof(skyU) atIndex:0];
    [enc setFragmentTexture:envCube atIndex:2];
    [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];

    // 2. メイン（不透明 → 透過 → 透明の順。GLSL の gl_FrontFacing と同じ判定にする）。
    [self bindMainFragmentState:enc frameUniforms:&u matBuf:matBuf envCube:envCube];
    for (int pidx = 0; pidx < 2; pidx++) {
        if (pidx == 1 && hasTrans) {
            [enc endEncoding];
            id<MTLTexture> copySrc = rtMode ? _rtResolve[camRt] : _sceneResolve;
            id<MTLBlitCommandEncoder> blit = [cmd blitCommandEncoder];
            [blit copyFromTexture:copySrc sourceSlice:0 sourceLevel:0
                     sourceOrigin:MTLOriginMake(0, 0, 0)
                       sourceSize:MTLSizeMake(copySrc.width, copySrc.height, 1)
                        toTexture:_sceneCopyTex destinationSlice:0 destinationLevel:0
                destinationOrigin:MTLOriginMake(0, 0, 0)];
            [blit endEncoding];
            pass.colorAttachments[0].loadAction = MTLLoadActionLoad;
            pass.depthAttachment.loadAction = MTLLoadActionLoad;
            enc = [cmd renderCommandEncoderWithDescriptor:pass];
            if (!enc) return NO;
            enc.label = @"SceneTransmissive";
            [enc setViewport:vp];
            [self bindMainFragmentState:enc frameUniforms:&u matBuf:matBuf envCube:envCube];
        }
        int from = pidx == 0 ? 0 : opaqueCount;
        int to = pidx == 0 ? opaqueCount : instanceCount;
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
                [enc setFragmentTexture:(hasTrans ? _sceneCopyTex : _whiteTex) atIndex:9];
                [enc setFragmentSamplerState:[self mapSampler:((flags & BS_MAT_FLAG_MAP_ALBEDO) != 0 ? (int)M[BS_MAT_MAP_ALBEDO] : 0)] atIndex:0];
                [enc setFragmentSamplerState:[self mapSampler:((flags & BS_MAT_FLAG_MAP_METAL_ROUGH) != 0 ? (int)M[BS_MAT_MAP_METAL_ROUGH] : 0)] atIndex:1];
                [enc setFragmentSamplerState:[self mapSampler:((flags & BS_MAT_FLAG_MAP_NORMAL) != 0 ? (int)M[BS_MAT_MAP_NORMAL] : 0)] atIndex:2];
                [enc setFragmentSamplerState:[self mapSampler:((flags & BS_MAT_FLAG_MAP_OCCLUSION) != 0 ? (int)M[BS_MAT_MAP_OCCLUSION] : 0)] atIndex:3];
                [enc setFragmentSamplerState:[self mapSampler:((flags & BS_MAT_FLAG_MAP_EMISSIVE) != 0 ? (int)M[BS_MAT_MAP_EMISSIVE] : 0)] atIndex:4];
            }
            MainVertexUniforms vu;
            vu.u_model = bs_mat4_from_cols(inst + BS_INST_MODEL);
            vu.u_view_proj = viewProj;
            vu.u_normal_matrix = bs_normal_from_model(inst + BS_INST_MODEL);
            int skinFlag = 0, morphCount = 0;
            float morphWeights[8];
            [self bindSkinMorphInEncoder:enc inst:inst world:world mesh:mesh
                                 skinOut:&skinFlag morphCountOut:&morphCount weightsOut:morphWeights];
            vu.u_skin = skinFlag;
            vu.u_morph_count = morphCount;
            for (int j = 0; j < 8; j++) {
                vu.u_morph_weights[j] = morphWeights[j];
            }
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

    [self drawBatchesInEncoder:enc frame:frame matBase:matBase matTotal:matTotal viewProj:viewProj time:time frameUniforms:&u];
    float camInfoM3[20];
    memset(camInfoM3, 0, sizeof(camInfoM3));
    bs_camera_info(world, (int32_t)bs_camera_active(world), camInfoM3, 20);
    [self drawSpritesPointsLinesInEncoder:enc frame:frame viewProj:viewProj width:width height:height camInfo:camInfoM3];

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
    if (rtMode) {
        _skyPipeline = svSky;
        _mainOpaquePipeline = svMO;
        _mainBlendPipeline = svMB;
        _batchPipeline = svB;
        _batchBlendPipeline = svBB;
        _spritePipeline = svSp;
        _pointPipeline = svPt;
        _line2Pipeline = svL2;
        _linePipeline = svL;
    }
    if (rtMode && !postActive) {
        if (hasTrans) {
            [self presentLinearTexture:_rtResolve[camRt] width:width height:height cmd:cmd color:origColor];
        } else {
            [self presentRtSlot:camRt format:rtFormat width:width height:height cmd:cmd color:origColor];
        }
    } else if (postActive) {
        id<MTLTexture> src = rtMode ? _rtResolve[camRt] : _sceneResolve;
        for (int i = 0; i < postCount; i++) {
            const float *pp = frame + postBase + i * BS_FRAME_POST_WORDS;
            BOOL last = (i == postCount - 1);
            id<MTLTexture> dst = last ? origColor : _postTex[1 - (i % 2)];
            MTLRenderPassDescriptor *pd = [MTLRenderPassDescriptor renderPassDescriptor];
            pd.colorAttachments[0].texture = dst;
            pd.colorAttachments[0].loadAction = MTLLoadActionDontCare;
            pd.colorAttachments[0].storeAction = MTLStoreActionStore;
            pd.renderTargetWidth = (NSUInteger)width;
            pd.renderTargetHeight = (NSUInteger)height;
            id<MTLRenderCommandEncoder> pe = [cmd renderCommandEncoderWithDescriptor:pd];
            if (!pe) break;
            [pe setViewport:vp];
            [pe setRenderPipelineState:(dst.sampleCount > 1 ? _postPipelineN : _postPipeline1)];
            [pe setDepthStencilState:_depthSky];
            [pe setCullMode:MTLCullModeNone];
            PostUniforms pu;
            pu.u_p0 = simd_make_float4(pp[2], pp[3], pp[4], pp[5]);
            pu.u_p1 = simd_make_float4(pp[6], pp[7], 1, 0);
            pu.u_meta = simd_make_float4(pp[0], pp[1], 1.0f / width, 1.0f / height);
            [pe setFragmentBytes:&pu length:sizeof(pu) atIndex:0];
            [pe setFragmentTexture:src atIndex:0];
            [pe setFragmentTexture:(rtMode ? _rtDepth[camRt] : _sceneDepth) atIndex:1];
            [pe drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
            [pe endEncoding];
            if (!last) src = dst;
        }
        pass.colorAttachments[0].texture = origColor;
        pass.colorAttachments[0].resolveTexture = nil;
        pass.depthAttachment.texture = origDepth;
    } else if (hasTrans) {
        [self presentLinearTexture:_sceneResolve width:width height:height cmd:cmd color:origColor];
    }
    return YES;
}

- (void)syncBatchesWithFrame:(const float *)frame {
    int descBase = (int)frame[BS_HDR_BATCH_OFFSET];
    int descCount = (int)frame[BS_HDR_BATCH_COUNT];
    if (descCount < 0) descCount = 0;
    if (descCount > BS_MAX_BATCHES) descCount = BS_MAX_BATCHES;
    int matOff = (int)frame[BS_HDR_BATCH_MATRIX_OFFSET];
    int matCount = (int)frame[BS_HDR_BATCH_MATRIX_COUNT];
    if (matCount < 0) matCount = 0;
    if (matCount > BS_MAX_BATCH_INSTANCES) matCount = BS_MAX_BATCH_INSTANCES;
    _batchCount = descCount;
    for (int i = 0; i < descCount; i++) {
        const float *d = frame + descBase + i * BS_FRAME_BATCH_WORDS;
        _batchDescs[i].mesh = (int)d[0];
        _batchDescs[i].mat = (int)d[1];
        _batchDescs[i].count = (int)d[2];
        _batchDescs[i].off = (int)d[3];
        _batchDescs[i].cast = (int)d[4];
    }
    if (matCount > 0) {
        memcpy(_batchInstanceBuf.contents, frame + matOff, (size_t)matCount * 16 * sizeof(float));
    }
}

- (void)drawBatchesInEncoder:(id<MTLRenderCommandEncoder>)enc
                       frame:(const float *)frame
                    matBase:(int)matBase
                   matTotal:(int)matTotal
                 viewProj:(simd_float4x4)viewProj
                     time:(float)time
                 frameUniforms:(const MainFrameUniforms *)fu {
    if (_batchCount == 0) return;
    [enc setRenderPipelineState:_batchPipeline];
    [enc setFragmentBytes:fu length:sizeof(MainFrameUniforms) atIndex:0];
    MainVertexUniforms bvu;
    bvu.u_model = matrix_identity_float4x4;
    bvu.u_view_proj = viewProj;
    bvu.u_normal_matrix = matrix_identity_float3x3;
    bvu.u_skin = 0;
    bvu.u_morph_count = 0;
    for (int j = 0; j < 8; j++) {
        bvu.u_morph_weights[j] = 0.0f;
    }
    [self bindDummySkinMorphInEncoder:enc];
    [enc setVertexBytes:&bvu length:sizeof(bvu) atIndex:1];
    [enc setFragmentTexture:_shadowTexture[0] atIndex:0];
    [enc setFragmentTexture:(_shadowTexture[1] ? _shadowTexture[1] : _shadowTexture[0]) atIndex:1];
    [self bindVsmTextures:enc];
    [enc setFragmentTexture:(_shadowTexture[2] ? _shadowTexture[2] : _shadowTexture[0]) atIndex:11];
    [enc setFragmentTexture:(_shadowTexture[3] ? _shadowTexture[3] : _shadowTexture[0]) atIndex:12];
    [enc setFragmentTexture:[self envCubeForFrame:frame] atIndex:2];
    [enc setFragmentTexture:_brdfTex atIndex:3];
    for (int bi = 0; bi < _batchCount; bi++) {
        int mesh = _batchDescs[bi].mesh;
        int count = _batchDescs[bi].count;
        if (mesh < 0 || (uint32_t)mesh >= _meshCount || !_meshVB[mesh] || !_meshIB[mesh] || count <= 0) continue;
        int matIdx = _batchDescs[bi].mat;
        if (matTotal > 0) { if (matIdx < 0 || matIdx >= matTotal) matIdx = 0; } else matIdx = -1;
        const float *M = matIdx >= 0 ? frame + matBase + matIdx * BS_FRAME_MATERIAL_STRIDE : NULL;
        int flags = M ? (int)M[BS_MAT_FLAGS] : 0;
        BOOL blend = (flags & BS_MAT_FLAG_ALPHA_BLEND) && !(flags & BS_MAT_FLAG_ALPHA_MASK);
        [enc setRenderPipelineState:blend ? _batchBlendPipeline : _batchPipeline];
        [enc setDepthStencilState:blend ? _depthBlend : _depthMain];
        [enc setCullMode:(flags & BS_MAT_FLAG_CULL_BACK) ? MTLCullModeBack : MTLCullModeNone];
        [enc setFragmentTexture:[self mapTexture:(M && (flags & BS_MAT_FLAG_MAP_ALBEDO)) ? (int)M[BS_MAT_MAP_ALBEDO] : 0] atIndex:4];
        [enc setFragmentTexture:[self mapTexture:(M && (flags & BS_MAT_FLAG_MAP_METAL_ROUGH)) ? (int)M[BS_MAT_MAP_METAL_ROUGH] : 0] atIndex:5];
        [enc setFragmentTexture:[self mapTexture:(M && (flags & BS_MAT_FLAG_MAP_NORMAL)) ? (int)M[BS_MAT_MAP_NORMAL] : 0] atIndex:6];
        [enc setFragmentTexture:[self mapTexture:(M && (flags & BS_MAT_FLAG_MAP_OCCLUSION)) ? (int)M[BS_MAT_MAP_OCCLUSION] : 0] atIndex:7];
        [enc setFragmentTexture:[self mapTexture:(M && (flags & BS_MAT_FLAG_MAP_EMISSIVE)) ? (int)M[BS_MAT_MAP_EMISSIVE] : 0] atIndex:8];
        [enc setFragmentTexture:_whiteTex atIndex:9];
        [enc setFragmentSamplerState:[self mapSampler:(M && (flags & BS_MAT_FLAG_MAP_ALBEDO)) ? (int)M[BS_MAT_MAP_ALBEDO] : 0] atIndex:0];
        [enc setFragmentSamplerState:[self mapSampler:(M && (flags & BS_MAT_FLAG_MAP_METAL_ROUGH)) ? (int)M[BS_MAT_MAP_METAL_ROUGH] : 0] atIndex:1];
        [enc setFragmentSamplerState:[self mapSampler:(M && (flags & BS_MAT_FLAG_MAP_NORMAL)) ? (int)M[BS_MAT_MAP_NORMAL] : 0] atIndex:2];
        [enc setFragmentSamplerState:[self mapSampler:(M && (flags & BS_MAT_FLAG_MAP_OCCLUSION)) ? (int)M[BS_MAT_MAP_OCCLUSION] : 0] atIndex:3];
        [enc setFragmentSamplerState:[self mapSampler:(M && (flags & BS_MAT_FLAG_MAP_EMISSIVE)) ? (int)M[BS_MAT_MAP_EMISSIVE] : 0] atIndex:4];
        MainInstanceUniforms iu;
        memset(&iu, 0, sizeof(iu));
        if (M) {
            iu.u_base_color_t = simd_make_float4(M[1], M[2], M[3], M[4]);
            iu.u_emissive_t = simd_make_float4(M[7], M[8], M[9], M[10]);
            iu.u_material_t = simd_make_float4(M[5], M[6], (float)matIdx, time);
            iu.u_params_t = simd_make_float4(M[11], M[12], M[13], M[14]);
        } else {
            iu.u_base_color_t = simd_make_float4(1, 1, 1, 1);
            iu.u_material_t = simd_make_float4(0, 0.5f, 0, time);
        }
        [enc setFragmentBytes:&iu length:sizeof(iu) atIndex:1];
        [enc setVertexBuffer:_meshVB[mesh] offset:0 atIndex:0];
        [enc setVertexBuffer:_batchInstanceBuf offset:(NSUInteger)(_batchDescs[bi].off * 16 * sizeof(float)) atIndex:2];
        [enc drawIndexedPrimitives:MTLPrimitiveTypeTriangle
                        indexCount:_meshIndexCount[mesh]
                         indexType:MTLIndexTypeUInt32
                       indexBuffer:_meshIB[mesh]
                 indexBufferOffset:0
                     instanceCount:(NSUInteger)count];
    }
}

- (void)drawSpritesPointsLinesInEncoder:(id<MTLRenderCommandEncoder>)enc
                                  frame:(const float *)frame
                               viewProj:(simd_float4x4)viewProj
                                  width:(float)width
                                 height:(float)height
                                camInfo:(const float *)camInfo {
    float fx = camInfo[14], fy = camInfo[15], fz = camInfo[16];
    float fl = sqrtf(fx * fx + fy * fy + fz * fz);
    if (fl < 1e-6f) fl = 1.0f;
    simd_float3 fwd = simd_make_float3(fx / fl, fy / fl, fz / fl);
    simd_float3 upRef = fabsf(fwd.y) > 0.999f ? simd_make_float3(0, 0, -1) : simd_make_float3(0, 1, 0);
    simd_float3 right = simd_normalize(simd_cross(fwd, upRef));
    simd_float3 up = simd_cross(right, fwd);
    simd_float3 eye = simd_make_float3(frame[8], frame[9], frame[10]);

    int sprBase = (int)frame[BS_HDR_SPRITE_OFFSET];
    int sprCount = (int)frame[BS_HDR_SPRITE_COUNT];
    if (sprCount < 0) sprCount = 0;
    if (sprCount > BS_MAX_SPRITES) sprCount = BS_MAX_SPRITES;
    if (sprCount > 0) {
        [enc setRenderPipelineState:_spritePipeline];
        [enc setDepthStencilState:_depthBlend];
        [enc setCullMode:MTLCullModeNone];
        [enc setVertexBuffer:_batchInstanceBuf offset:0 atIndex:0];
        for (int i = 0; i < sprCount; i++) {
            const float *sp = frame + sprBase + i * BS_FRAME_SPRITE_WORDS;
            SpriteUniforms su;
            su.u_view_proj = viewProj;
            su.u_cam_right = simd_make_float4(right, 0);
            su.u_cam_up = simd_make_float4(up, 0);
            su.u_pos_size = simd_make_float4(sp[0], sp[1], sp[2], sp[3]);
            su.u_color = simd_make_float4(sp[5], sp[6], sp[7], sp[8]);
            su.u_rot = sp[4];
            int texId = (int)sp[9];
            id<MTLTexture> tex = _whiteTex;
            float has = 0;
            if (texId > 0 && texId < BS_MAX_TEXTURES && _tex[texId]) { tex = _tex[texId]; has = 1; }
            su.u_has_map = has;
            su.pad0 = 0; su.pad1 = 0;
            [enc setVertexBytes:&su length:sizeof(su) atIndex:0];
            [enc setFragmentBytes:&su length:sizeof(su) atIndex:0];
            [enc setFragmentTexture:tex atIndex:0];
            [enc drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:6];
        }
    }

    int ptBase = (int)frame[BS_HDR_POINT_OFFSET];
    int ptCount = (int)frame[BS_HDR_POINT_COUNT];
    if (ptCount < 0) ptCount = 0;
    if (ptCount > BS_MAX_POINTS) ptCount = BS_MAX_POINTS;
    if (ptCount > 0) {
        memcpy(_pointBuf.contents, frame + ptBase, (size_t)ptCount * 5 * sizeof(float));
        PointUniforms pu;
        pu.u_view_proj = viewProj;
        pu.u_camera_pos = simd_make_float4(eye, 0);
        pu.u_params = simd_make_float4(height / (2.0f * tanf(camInfo[10] * 0.5f)), 0, 0, 0);
        [enc setRenderPipelineState:_pointPipeline];
        [enc setDepthStencilState:_depthBlend];
        [enc setCullMode:MTLCullModeNone];
        [enc setVertexBuffer:_pointBuf offset:0 atIndex:0];
        [enc setVertexBytes:&pu length:sizeof(pu) atIndex:1];
        [enc drawPrimitives:MTLPrimitiveTypePoint vertexStart:0 vertexCount:(NSUInteger)ptCount];
    }

    int lnBase = (int)frame[BS_HDR_LINE_OFFSET];
    int lnCount = (int)frame[BS_HDR_LINE_COUNT];
    if (lnCount < 0) lnCount = 0;
    if (lnCount > BS_MAX_LINE_VERTS) lnCount = BS_MAX_LINE_VERTS;
    if (lnCount > 0) {
        memcpy(_line2Buf.contents, frame + lnBase, (size_t)lnCount * 4 * sizeof(float));
        LineVertexUniforms lu;
        lu.u_view_proj = viewProj;
        [enc setRenderPipelineState:_line2Pipeline];
        [enc setDepthStencilState:_depthLine];
        [enc setCullMode:MTLCullModeNone];
        [enc setVertexBuffer:_line2Buf offset:0 atIndex:0];
        [enc setVertexBytes:&lu length:sizeof(lu) atIndex:1];
        [enc drawPrimitives:MTLPrimitiveTypeLine vertexStart:0 vertexCount:(NSUInteger)lnCount];
    }
}

- (void)ensurePostTargetsWithWidth:(int)w height:(int)h {
    if (_postW == w && _postH == h && _sceneTex) return;
    MTLTextureDescriptor *cd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:_colorPixelFormat
                                                                                  width:w height:h mipmapped:NO];
    cd.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
    cd.storageMode = MTLStorageModePrivate;
    cd.sampleCount = _sampleCount;
    _sceneTex = [_device newTextureWithDescriptor:cd];
    MTLTextureDescriptor *rd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:_colorPixelFormat
                                                                                  width:w height:h mipmapped:NO];
    rd.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
    rd.storageMode = MTLStorageModePrivate;
    rd.sampleCount = 1;
    _sceneResolve = [_device newTextureWithDescriptor:rd];
    MTLTextureDescriptor *dd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatDepth32Float
                                                                                  width:w height:h mipmapped:NO];
    dd.usage = MTLTextureUsageRenderTarget;
    dd.storageMode = MTLStorageModePrivate;
    dd.sampleCount = _sampleCount;
    _sceneDepth = [_device newTextureWithDescriptor:dd];
    MTLTextureDescriptor *scd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:_colorPixelFormat
                                                                                 width:w height:h mipmapped:NO];
    scd.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
    scd.storageMode = MTLStorageModePrivate;
    scd.sampleCount = 1;
    _sceneCopyTex = [_device newTextureWithDescriptor:scd];
    for (int i = 0; i < 2; i++) {
        MTLTextureDescriptor *pd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:_colorPixelFormat
                                                                                      width:w height:h mipmapped:NO];
        pd.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
        pd.storageMode = MTLStorageModePrivate;
        pd.sampleCount = 1;
        _postTex[i] = [_device newTextureWithDescriptor:pd];
    }
    _postW = w;
    _postH = h;
}

- (BOOL)ensureRtSlot:(int)slot info:(const float *)info error:(NSError **)error {
    int w = (int)info[1], h = (int)info[2], samples = (int)info[3], format = (int)info[4];
    NSString *sig = [NSString stringWithFormat:@"%dx%dx%dx%d", w, h, samples, format];
    if (_rtSig[slot] && [_rtSig[slot] isEqualToString:sig] && _rtColor[slot]) return YES;
    MTLPixelFormat cf = format == 2 ? MTLPixelFormatRGBA32Float : format == 1 ? MTLPixelFormatRGBA16Float : _colorPixelFormat;
    NSUInteger sc = samples > 1 ? (NSUInteger)samples : 1;
    MTLTextureDescriptor *cd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:cf width:w height:h mipmapped:NO];
    cd.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
    cd.storageMode = MTLStorageModePrivate;
    cd.sampleCount = sc;
    cd.textureType = sc > 1 ? MTLTextureType2DMultisample : MTLTextureType2D;
    _rtColor[slot] = [_device newTextureWithDescriptor:cd];
    if (sc > 1) {
        MTLTextureDescriptor *rd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:cf width:w height:h mipmapped:NO];
        rd.usage = MTLTextureUsageRenderTarget | MTLTextureUsageShaderRead;
        rd.storageMode = MTLStorageModePrivate;
        rd.sampleCount = 1;
        _rtResolve[slot] = [_device newTextureWithDescriptor:rd];
    } else {
        _rtResolve[slot] = _rtColor[slot];
    }
    MTLTextureDescriptor *dd = [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatDepth32Float width:w height:h mipmapped:NO];
    dd.usage = MTLTextureUsageRenderTarget;
    dd.storageMode = MTLStorageModePrivate;
    dd.sampleCount = sc;
    dd.textureType = sc > 1 ? MTLTextureType2DMultisample : MTLTextureType2D;
    _rtDepth[slot] = [_device newTextureWithDescriptor:dd];
    MTLVertexDescriptor *mainVD = bs_main_vertex_descriptor();
    MTLVertexDescriptor *lineVD = bs_line_vertex_descriptor();
    MTLVertexDescriptor *pointVD = bs_point_vertex_descriptor();
    MTLVertexDescriptor *line2VD = bs_line2_vertex_descriptor();
    _rtSky[slot] = bs_pipeline(_device, _library, @"sky_vertex", @"sky_fragment", cf, nil, sc, NO, error);
    _rtMainOpaque[slot] = bs_pipeline(_device, _library, @"main_vertex", @"main_fragment", cf, mainVD, sc, NO, error);
    _rtMainBlend[slot] = bs_pipeline(_device, _library, @"main_vertex", @"main_fragment", cf, mainVD, sc, YES, error);
    _rtBatch[slot] = bs_pipeline(_device, _library, @"batch_vertex", @"main_fragment", cf, mainVD, sc, NO, error);
    _rtBatchBlend[slot] = bs_pipeline(_device, _library, @"batch_vertex", @"main_fragment", cf, mainVD, sc, YES, error);
    _rtSprite[slot] = bs_pipeline(_device, _library, @"sprite_vertex", @"sprite_fragment", cf, nil, sc, YES, error);
    _rtPoint[slot] = bs_pipeline(_device, _library, @"point_vertex", @"point_fragment", cf, pointVD, sc, YES, error);
    _rtLine2[slot] = bs_pipeline(_device, _library, @"line2_vertex", @"line2_fragment", cf, line2VD, sc, NO, error);
    _rtLine[slot] = bs_pipeline(_device, _library, @"line_vertex", @"line_fragment", cf, lineVD, sc, NO, error);
    if (!_rtSky[slot] || !_rtMainOpaque[slot] || !_rtMainBlend[slot] || !_rtBatch[slot] || !_rtBatchBlend[slot] ||
        !_rtSprite[slot] || !_rtPoint[slot] || !_rtLine2[slot] || !_rtLine[slot]) {
        return NO;
    }
    _rtSig[slot] = sig;
    _rtSamples[slot] = samples;
    return YES;
}

- (void)bindMainFragmentState:(id<MTLRenderCommandEncoder>)enc
                 frameUniforms:(const MainFrameUniforms *)u
                        matBuf:(id<MTLBuffer>)matBuf
                       envCube:(id<MTLTexture>)envCube {
    [enc setFrontFacingWinding:MTLWindingCounterClockwise];
    [enc setFragmentTexture:_shadowTexture[0] atIndex:0];
    [enc setFragmentTexture:(_shadowTexture[1] ? _shadowTexture[1] : _shadowTexture[0]) atIndex:1];
    [self bindVsmTextures:enc];
    [enc setFragmentTexture:(_shadowTexture[2] ? _shadowTexture[2] : _shadowTexture[0]) atIndex:11];
    [enc setFragmentTexture:(_shadowTexture[3] ? _shadowTexture[3] : _shadowTexture[0]) atIndex:12];
    [enc setFragmentTexture:envCube atIndex:2];
    [enc setFragmentTexture:_brdfTex atIndex:3];
    [enc setFragmentBytes:u length:sizeof(*u) atIndex:0];
    if (matBuf) {
        [enc setFragmentBuffer:matBuf offset:0 atIndex:2];
    }
}

- (void)presentLinearTexture:(id<MTLTexture>)src width:(float)width height:(float)height
                         cmd:(id<MTLCommandBuffer>)cmd color:(id<MTLTexture>)color {
    MTLRenderPassDescriptor *pd = [MTLRenderPassDescriptor renderPassDescriptor];
    pd.colorAttachments[0].texture = color;
    pd.colorAttachments[0].loadAction = MTLLoadActionDontCare;
    pd.colorAttachments[0].storeAction = MTLStoreActionStore;
    pd.renderTargetWidth = (NSUInteger)width;
    pd.renderTargetHeight = (NSUInteger)height;
    id<MTLRenderCommandEncoder> pe = [cmd renderCommandEncoderWithDescriptor:pd];
    if (!pe) return;
    MTLViewport vp = { 0.0, 0.0, (double)width, (double)height, 0.0, 1.0 };
    [pe setViewport:vp];
    [pe setRenderPipelineState:_postPipeline1];
    [pe setDepthStencilState:_depthSky];
    [pe setCullMode:MTLCullModeNone];
    PostUniforms pu;
    pu.u_p0 = simd_make_float4(1.0f, 2.2f, 1.0f, 0.0f);
    pu.u_p1 = simd_make_float4(0, 0, 0, 0);
    pu.u_meta = simd_make_float4(0, 0, 1.0f / width, 1.0f / height);
    [pe setFragmentBytes:&pu length:sizeof(pu) atIndex:0];
    [pe setFragmentTexture:src atIndex:0];
    [pe setFragmentTexture:_sceneDepth atIndex:1];
    [pe drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
    [pe endEncoding];
}

- (void)presentRtSlot:(int)slot format:(int)format width:(float)width height:(float)height
                  cmd:(id<MTLCommandBuffer>)cmd color:(id<MTLTexture>)color {
    if (format == 0) {
        id<MTLTexture> src = _rtResolve[slot];
        id<MTLBlitCommandEncoder> blit = [cmd blitCommandEncoder];
        [blit copyFromTexture:src sourceSlice:0 sourceLevel:0
                 sourceOrigin:MTLOriginMake(0, 0, 0)
                   sourceSize:MTLSizeMake(src.width, src.height, 1)
                    toTexture:color destinationSlice:0 destinationLevel:0
            destinationOrigin:MTLOriginMake(0, 0, 0)];
        [blit endEncoding];
    } else {
        MTLRenderPassDescriptor *pd = [MTLRenderPassDescriptor renderPassDescriptor];
        pd.colorAttachments[0].texture = color;
        pd.colorAttachments[0].loadAction = MTLLoadActionDontCare;
        pd.colorAttachments[0].storeAction = MTLStoreActionStore;
        pd.renderTargetWidth = (NSUInteger)width;
        pd.renderTargetHeight = (NSUInteger)height;
        id<MTLRenderCommandEncoder> pe = [cmd renderCommandEncoderWithDescriptor:pd];
        if (!pe) return;
        MTLViewport vp = { 0.0, 0.0, (double)width, (double)height, 0.0, 1.0 };
        [pe setViewport:vp];
        [pe setRenderPipelineState:_postPipeline1];
        [pe setDepthStencilState:_depthSky];
        [pe setCullMode:MTLCullModeNone];
        PostUniforms pu;
        pu.u_p0 = simd_make_float4(1.0f, 2.2f, 1.0f, 0.0f);
        pu.u_p1 = simd_make_float4(0, 0, 0, 0);
        pu.u_meta = simd_make_float4(0, 0, 1.0f / width, 1.0f / height);
        [pe setFragmentBytes:&pu length:sizeof(pu) atIndex:0];
        [pe setFragmentTexture:_rtResolve[slot] atIndex:0];
        [pe setFragmentTexture:_rtDepth[slot] atIndex:1];
        [pe drawPrimitives:MTLPrimitiveTypeTriangle vertexStart:0 vertexCount:3];
        [pe endEncoding];
    }
}

@end