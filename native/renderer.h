#ifndef BLOODSTONE_NATIVE_RENDERER_H
#define BLOODSTONE_NATIVE_RENDERER_H

#import <Foundation/Foundation.h>
#import <Metal/Metal.h>
#import <QuartzCore/QuartzCore.h>
#include "frame.h"
#include "bloodstone.h"

extern NSString *const BSRendererErrorDomain;
enum {
    BSRendererErrorMetal = 3,
    BSRendererErrorShader = 4,
};

@interface BSRenderer : NSObject

@property (nonatomic, readonly) id<MTLDevice> device;
@property (nonatomic, readonly) id<MTLCommandQueue> commandQueue;
@property (nonatomic, readonly) MTLPixelFormat colorPixelFormat;
@property (nonatomic, readonly) NSUInteger sampleCount;
@property (nonatomic, readonly) uint64_t shadowPasses;
@property (nonatomic, readonly) uint64_t shadowSkips;

// シェーダーを読み込んでコンパイルし、パイプライン一式を作る。
// 失敗時は nil を返し、*error に BSRendererErrorDomain（code は 3 か 4）を入れる。
+ (instancetype)rendererWithDevice:(id<MTLDevice>)device
                      colorFormat:(MTLPixelFormat)colorFormat
                       sampleCount:(NSUInteger)sampleCount
                             error:(NSError **)error;

- (void)syncMeshesWithWorld:(bloodstone_World *)world;
- (void)syncTexturesWithWorld:(bloodstone_World *)world;
- (void)syncEnvironmentWithWorld:(bloodstone_World *)world;
- (void)syncSkinMorphWithWorld:(bloodstone_World *)world;

// シャドウ深度パス（2048×2048、サンプル数 1）。影を落とす光源がなければ何もせず YES。
- (BOOL)encodeShadowPassForFrame:(const float *)frame
                           world:(bloodstone_World *)world
                   commandBuffer:(id<MTLCommandBuffer>)cmd
                           error:(NSError **)error;

// 空 → メイン → 選択線分を passDescriptor のカラー・深度に描く。
- (BOOL)encodeScenePassForFrame:(const float *)frame
                          world:(bloodstone_World *)world
                  passDescriptor:(MTLRenderPassDescriptor *)pass
                  commandBuffer:(id<MTLCommandBuffer>)cmd
                      selection:(int)selection
                          error:(NSError **)error;

@end

#endif
