#ifndef __SoftClipCurve_h__
#define __SoftClipCurve_h__

static inline float softClip(float x){
  return x/(1.0f+(x < 0.0f ? -x : x));
}

#endif // __SoftClipCurve_h__
