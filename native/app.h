#ifndef BLOODSTONE_NATIVE_APP_H
#define BLOODSTONE_NATIVE_APP_H

#import <AppKit/AppKit.h>
#import <MetalKit/MetalKit.h>
#include "frame.h"
#include "bloodstone.h"
#import "renderer.h"

@interface BSAppController : NSObject <NSApplicationDelegate, MTKViewDelegate>

- (instancetype)initWithWorld:(bloodstone_World *)world
                       device:(id<MTLDevice>)device
                     renderer:(BSRenderer *)renderer
                   startWidth:(int)width
                  startHeight:(int)height;

@end

#endif
