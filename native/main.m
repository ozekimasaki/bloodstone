#import <Foundation/Foundation.h>
#import <AppKit/AppKit.h>
#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>
#import <ImageIO/ImageIO.h>
#import <CoreGraphics/CoreGraphics.h>

#include <errno.h>
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#import "app.h"
#import "renderer.h"
#include "bsapi.h"
#include "image_decode/gltf_images.h"

enum {
    BS_ERR_FORMAT_C = -1,
    BS_ERR_VERSION_C = -2,
    BS_ERR_CAPACITY_C = -3,
    BS_ERR_RANGE_C = -4,
    BS_ERR_BUFFER_TOO_SMALL_C = -5,
    BS_ERR_UNSUPPORTED_C = -6,
    BS_ERR_STATE_C = -7,
};

typedef struct {
    const char *scenePath;
    const char *gltfPath;
    const char *offscreenPath;
    int width;
    int height;
    int steps;
    bool hasSteps;
    int viewMode;
    bool hasView;
} CLOptions;

static void print_usage(FILE *out) {
    fprintf(out,
            "usage: bloodstone-view [--scene <path.bscene>] [--gltf <path.glb>] [--width <px>] [--height <px>]\n"
            "                       [--offscreen <path.png>] [--steps <n>] [--view <lit|albedo|normal|shadow>]\n");
}

static bool parse_int_arg(const char *text, long minValue, long maxValue, long *out) {
    if (!text || text[0] == '\0') {
        return false;
    }
    errno = 0;
    char *end = NULL;
    long v = strtol(text, &end, 10);
    if (errno != 0 || end == text || *end != '\0') {
        return false;
    }
    if (v < minValue || v > maxValue) {
        return false;
    }
    *out = v;
    return true;
}

static int parse_args(int argc, char **argv, CLOptions *opt) {
    memset(opt, 0, sizeof(*opt));
    opt->width = 0;
    opt->height = 0;
    opt->steps = 0;
    opt->hasSteps = false;
    opt->viewMode = 0;
    opt->hasView = false;
    for (int i = 1; i < argc; i++) {
        const char *a = argv[i];
        if (strcmp(a, "--help") == 0 || strcmp(a, "-h") == 0) {
            print_usage(stdout);
            exit(0);
        } else if (strcmp(a, "--scene") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--scene requires a value\n");
                return 2;
            }
            opt->scenePath = argv[++i];
        } else if (strcmp(a, "--gltf") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--gltf requires a value\n");
                return 2;
            }
            opt->gltfPath = argv[++i];
        } else if (strcmp(a, "--offscreen") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--offscreen requires a value\n");
                return 2;
            }
            opt->offscreenPath = argv[++i];
        } else if (strcmp(a, "--width") == 0 || strcmp(a, "--height") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "%s requires a value\n", a);
                return 2;
            }
            long v = 0;
            if (!parse_int_arg(argv[++i], 1, 16384, &v)) {
                fprintf(stderr, "%s has an invalid value\n", a);
                return 2;
            }
            if (a[2] == 'w') {
                opt->width = (int)v;
            } else {
                opt->height = (int)v;
            }
        } else if (strcmp(a, "--steps") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--steps requires a value\n");
                return 2;
            }
            long v = 0;
            if (!parse_int_arg(argv[++i], 0, 1000000, &v)) {
                fprintf(stderr, "--steps has an invalid value\n");
                return 2;
            }
            opt->steps = (int)v;
            opt->hasSteps = true;
        } else if (strcmp(a, "--view") == 0) {
            if (i + 1 >= argc) {
                fprintf(stderr, "--view requires a value\n");
                return 2;
            }
            const char *v = argv[++i];
            if (strcmp(v, "lit") == 0) {
                opt->viewMode = 0;
            } else if (strcmp(v, "albedo") == 0) {
                opt->viewMode = 1;
            } else if (strcmp(v, "normal") == 0) {
                opt->viewMode = 2;
            } else if (strcmp(v, "shadow") == 0) {
                opt->viewMode = 3;
            } else {
                fprintf(stderr, "--view has an invalid value: %s\n", v);
                return 2;
            }
            opt->hasView = true;
        } else {
            fprintf(stderr, "Unknown argument: %s\n", a);
            print_usage(stderr);
            return 2;
        }
    }
    return 0;
}

static const char *bs_error_message(int32_t code) {
    switch (code) {
        case BS_ERR_FORMAT_C: return "Invalid file format.";
        case BS_ERR_VERSION_C: return "Unsupported version.";
        case BS_ERR_CAPACITY_C: return "Capacity limit reached (vertices, indices, meshes, materials, entities, bodies, or lights).";
        case BS_ERR_RANGE_C: return "Value or index is out of range.";
        case BS_ERR_BUFFER_TOO_SMALL_C: return "Output buffer is too small.";
        case BS_ERR_UNSUPPORTED_C: return "Unsupported feature.";
        case BS_ERR_STATE_C: return "Cannot perform this action in the current state.";
        default: return "Unknown error.";
    }
}

static bloodstone_World *bs_world_create(void) {
    size_t size = bs_world_size();
    size_t aligned = (size + 15u) & ~(size_t)15u;
    void *mem = NULL;
    if (posix_memalign(&mem, 16, aligned) != 0 || !mem) {
        return NULL;
    }
    memset(mem, 0, aligned);
    return (bloodstone_World *)mem;
}

// シーン・glTF またはデモを構築し、--steps があれば固定ステップを実行する。
static int bs_setup_world(bloodstone_World *world, const CLOptions *opt) {
    char api_err[256];
    if (bs_api_load(api_err, sizeof(api_err)) != 0) {
        fprintf(stderr, "Failed to bind engine API: %s\n", api_err);
        return 5;
    }
    if (opt->scenePath) {
        NSString *path = [NSString stringWithUTF8String:opt->scenePath];
        NSData *data = [NSData dataWithContentsOfFile:path];
        if (!data) {
            fprintf(stderr, "Could not read scene file: %s\n", opt->scenePath);
            return 7;
        }
        int32_t rc = bs_scene_load(world, (const uint8_t *)data.bytes, data.length);
        if (rc < 0) {
            fprintf(stderr, "Failed to load scene (%s): %s\n", bs_error_message(rc), opt->scenePath);
            return 7;
        }
    } else if (opt->gltfPath) {
        // glTF のみの指定では空のシーンへ取り込む
    } else {
        int32_t rc = bs_demo_build(world);
        if (rc != 0) {
            fprintf(stderr, "Failed to build the demo scene: %s\n", bs_error_message(rc));
            return 5;
        }
    }
    if (opt->gltfPath) {
        NSString *path = [NSString stringWithUTF8String:opt->gltfPath];
        NSData *data = [NSData dataWithContentsOfFile:path];
        if (!data) {
            fprintf(stderr, "Could not read glTF file: %s\n", opt->gltfPath);
            return 7;
        }
        int32_t rc = bs_gltf_import_images(world, (const uint8_t *)data.bytes, data.length);
        if (rc < 0) {
            fprintf(stderr, "Failed to import glTF (%s): %s\n", bs_error_message(rc), opt->gltfPath);
            return 7;
        }
    }
    if (opt->hasSteps && opt->steps > 0) {
        for (int i = 0; i < opt->steps; i++) {
            int32_t rc = bs_physics_step_once(world);
            if (rc < 0) {
                fprintf(stderr, "Physics step failed: %s\n", bs_error_message(rc));
                return 5;
            }
        }
    }
    return 0;
}

static bool write_png_rgba(const char *path, const uint8_t *pixels, int width, int height) {
    CGColorSpaceRef colorSpace = CGColorSpaceCreateWithName(kCGColorSpaceSRGB);
    if (!colorSpace) {
        return false;
    }
    size_t rowBytes = (size_t)width * 4u;
    CGDataProviderRef provider = CGDataProviderCreateWithData(NULL, pixels, rowBytes * (size_t)height, NULL);
    CGImageRef image = CGImageCreate((size_t)width, (size_t)height, 8, 32, rowBytes, colorSpace,
                                     (CGBitmapInfo)kCGImageAlphaLast, provider, NULL, false,
                                     kCGRenderingIntentDefault);
    bool ok = false;
    if (image) {
        CFURLRef url = CFURLCreateFromFileSystemRepresentation(NULL, (const UInt8 *)path, (CFIndex)strlen(path), false);
        CGImageDestinationRef dest = url ? CGImageDestinationCreateWithURL(url, CFSTR("public.png"), 1, NULL) : NULL;
        if (dest) {
            NSDictionary *props = @{ (__bridge NSString *)kCGImagePropertyProfileName: @"sRGB" };
            CGImageDestinationAddImage(dest, image, (__bridge CFDictionaryRef)props);
            ok = CGImageDestinationFinalize(dest);
            CFRelease(dest);
        }
        if (url) {
            CFRelease(url);
        }
        CGImageRelease(image);
    }
    CGDataProviderRelease(provider);
    CGColorSpaceRelease(colorSpace);
    return ok;
}

static int bs_run_offscreen(bloodstone_World *world, BSRenderer *renderer, const CLOptions *opt) {
    int width = opt->width > 0 ? opt->width : 800;
    int height = opt->height > 0 ? opt->height : 600;
    float *frame = malloc((size_t)BS_FRAME_MAX_WORDS * sizeof(float));
    if (!frame) {
        fprintf(stderr, "Could not allocate the frame buffer\n");
        return 6;
    }
    bs_set_viewport(world, (uint32_t)width, (uint32_t)height);
    bs_set_view_mode(world, (uint32_t)opt->viewMode);
    int32_t words = bs_build_frame(world, (uint32_t)width, (uint32_t)height, 1, frame, BS_FRAME_MAX_WORDS);
    if (words < 0) {
        fprintf(stderr, "Frame build failed: %s\n", bs_error_message(words));
        free(frame);
        return 5;
    }
    [renderer syncMeshesWithWorld:world];
    [renderer syncTexturesWithWorld:world];
    [renderer syncEnvironmentWithWorld:world];

    id<MTLDevice> device = renderer.device;
    MTLTextureDescriptor *colorDesc =
        [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatRGBA8Unorm
                                                           width:(NSUInteger)width
                                                          height:(NSUInteger)height
                                                       mipmapped:NO];
    colorDesc.storageMode = MTLStorageModeShared;
    colorDesc.usage = MTLTextureUsageRenderTarget;
    id<MTLTexture> colorTexture = [device newTextureWithDescriptor:colorDesc];

    MTLTextureDescriptor *depthDesc =
        [MTLTextureDescriptor texture2DDescriptorWithPixelFormat:MTLPixelFormatDepth32Float
                                                           width:(NSUInteger)width
                                                          height:(NSUInteger)height
                                                       mipmapped:NO];
    depthDesc.storageMode = MTLStorageModePrivate;
    depthDesc.usage = MTLTextureUsageRenderTarget;
    id<MTLTexture> depthTexture = [device newTextureWithDescriptor:depthDesc];
    if (!colorTexture || !depthTexture) {
        fprintf(stderr, "Could not create offscreen textures\n");
        free(frame);
        return 3;
    }

    MTLRenderPassDescriptor *pass = [MTLRenderPassDescriptor renderPassDescriptor];
    pass.colorAttachments[0].texture = colorTexture;
    pass.colorAttachments[0].loadAction = MTLLoadActionClear;
    pass.colorAttachments[0].storeAction = MTLStoreActionStore;
    pass.colorAttachments[0].clearColor = MTLClearColorMake(0.0, 0.0, 0.0, 1.0);
    pass.depthAttachment.texture = depthTexture;
    pass.depthAttachment.loadAction = MTLLoadActionClear;
    pass.depthAttachment.storeAction = MTLStoreActionStore;
    pass.depthAttachment.clearDepth = 1.0;

    id<MTLCommandBuffer> cmd = [renderer.commandQueue commandBuffer];
    NSError *err = nil;
    BOOL ok = [renderer encodeShadowPassForFrame:frame world:world commandBuffer:cmd error:&err];
    if (ok) {
        ok = [renderer encodeScenePassForFrame:frame world:world passDescriptor:pass commandBuffer:cmd selection:-1 error:&err];
    }
    if (!ok) {
        fprintf(stderr, "Failed to encode the render pass: %s\n", err.localizedDescription.UTF8String ?: "unknown");
        free(frame);
        return 3;
    }
    [cmd commit];
    [cmd waitUntilCompleted];
    if (cmd.status != MTLCommandBufferStatusCompleted) {
        fprintf(stderr, "Metal command buffer failed: %s\n",
                cmd.error.localizedDescription.UTF8String ?: "unknown");
        free(frame);
        return 3;
    }

    size_t rowBytes = (size_t)width * 4u;
    size_t byteCount = rowBytes * (size_t)height;
    uint8_t *pixels = malloc(byteCount);
    if (!pixels) {
        free(frame);
        return 6;
    }
    [colorTexture getBytes:pixels
               bytesPerRow:rowBytes
                fromRegion:MTLRegionMake2D(0, 0, (NSUInteger)width, (NSUInteger)height)
               mipmapLevel:0];
    for (size_t i = 3; i < byteCount; i += 4) {
        pixels[i] = 255;
    }
    bool wrote = write_png_rgba(opt->offscreenPath, pixels, width, height);
    free(pixels);
    free(frame);
    if (!wrote) {
        fprintf(stderr, "Failed to write PNG: %s\n", opt->offscreenPath);
        return 6;
    }
    return 0;
}

int main(int argc, char **argv) {
    @autoreleasepool {
        CLOptions opt;
        int parseCode = parse_args(argc, argv, &opt);
        if (parseCode != 0) {
            return parseCode;
        }

        id<MTLDevice> device = MTLCreateSystemDefaultDevice();
        if (!device) {
            fprintf(stderr, "Could not initialize the Metal device\n");
            return 3;
        }

        bloodstone_World *world = bs_world_create();
        if (!world) {
            fprintf(stderr, "Could not allocate the World\n");
            return 5;
        }
        int32_t rc = bs_world_init(world);
        if (rc != 0) {
            fprintf(stderr, "World initialization failed: %s\n", bs_error_message(rc));
            return 5;
        }
        int setupCode = bs_setup_world(world, &opt);
        if (setupCode != 0) {
            return setupCode;
        }

        if (opt.offscreenPath) {
            NSError *err = nil;
            BSRenderer *renderer = [BSRenderer rendererWithDevice:device
                                                      colorFormat:MTLPixelFormatRGBA8Unorm
                                                      sampleCount:1
                                                            error:&err];
            if (!renderer) {
                fprintf(stderr, "%s\n", err.localizedDescription.UTF8String ?: "Metal initialization failed");
                return err && err.code == BSRendererErrorShader ? 4 : 3;
            }
            return bs_run_offscreen(world, renderer, &opt);
        }

        NSUInteger samples = [device supportsTextureSampleCount:4] ? 4 : 1;
        NSError *err = nil;
        BSRenderer *renderer = [BSRenderer rendererWithDevice:device
                                                  colorFormat:MTLPixelFormatBGRA8Unorm
                                                  sampleCount:samples
                                                        error:&err];
        if (!renderer) {
            fprintf(stderr, "%s\n", err.localizedDescription.UTF8String ?: "Metal initialization failed");
            return err && err.code == BSRendererErrorShader ? 4 : 3;
        }
        if (opt.hasView) {
            bs_set_view_mode(world, (uint32_t)opt.viewMode);
        }

        int startWidth = opt.width > 0 ? opt.width : 1280;
        int startHeight = opt.height > 0 ? opt.height : 800;
        [NSApplication sharedApplication];
        [NSApp setActivationPolicy:NSApplicationActivationPolicyRegular];
        BSAppController *controller = [[BSAppController alloc] initWithWorld:world
                                                                      device:device
                                                                    renderer:renderer
                                                                  startWidth:startWidth
                                                                 startHeight:startHeight];
        NSApp.delegate = controller;
        [NSApp run];
        return 0;
    }
}
