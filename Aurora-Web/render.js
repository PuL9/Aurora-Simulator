'use strict';
// All passes operate on linear light. Only the final display pass encodes sRGB.
const displayFS=header+`
in vec2 uv;
out vec4 color;
uniform sampler2D radiance, landscape, bloom, irradiance, scattered;
uniform bool haveLand;
vec3 encode(vec3 c) {
  return mix(12.92*c,1.055*pow(c,vec3(1./2.4))-.055,step(.0031308,c));
}
void main(){
  vec3 L=texture(radiance,uv).rgb;
  vec3 haze=texture(bloom,uv).rgb*.59+texture(scattered,uv).rgb*1.31;
  vec3 w=ray(uv*2.-1.);
  float heading=atan(w.x,w.z)/tau+.5;
  vec3 glow=vec3(0.);
  if(kp>0.){
    glow=texture(irradiance,vec2(heading,.5)).rgb;
    glow=glow/(1.+glow.g*1.65);
    glow*=mix(vec3(1.),vec3(1.08,1.,.76),smoothstep(3.9,7.6,kp));
    L+=glow*vec3(.043,.03,.04)*exp(-max(0.,w.y)*11.);
  }
  if(haveLand){
    vec4 ground=texture(landscape,uv);
    if(ground.a>0.){
      float cover=min(ground.a,1.);
      vec3 rock=ground.rgb;
      if(kp>0.){
        float water=sat((ground.a-1.)/.65);
        float ripple=n(vec2(heading*200.,w.y*1150.+t*.22));
        // Water picks up a narrower band of sky than diffusely lit snow.
        float storm=smoothstep(3.9,7.6,kp);
        vec3 incident=glow;
        if(storm>0.){
          vec3 sky=vec3(0.);
          for(int i=1;i<=4;i++){
            float offset=.042*float(i);
            sky+=texture(irradiance,vec2(heading+offset,.5)).rgb;
            sky+=texture(irradiance,vec2(heading-offset,.5)).rgb;
          }
          sky/=8.+1.65*sky.g;
          incident=mix(glow,sky,.76*storm*(1.-water));
        }
        rock+=incident*(rock*(.86+storm*.86+1.12*water)+water*(.063+.068*storm)*ripple*ripple);
      }
      rock*=mix(1.,.66,smoothstep(3.9,7.6,kp));
      L=L*(1.-cover)+rock;
      haze*=1.-cover;
    }
  }
  L+=haze*.082;
  L*=1.22;
  // Soft, luminance-preserving shoulder. Let just the cores approach white.
  float peak=max(L.r,max(L.g,L.b));
  L/=1.+.94*peak;
  L=mix(L,vec3(1.),.165*smoothstep(1.4,6.,peak));
  float dither=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))))-.5;
  color=vec4(encode(max(L,vec3(0.)))+dither/255.,1.);
}`;
const blurFS=header+`
in vec2 uv; out vec4 color;
uniform sampler2D src;
uniform vec2 dir;
void main(){
  vec3 c=texture(src,uv).rgb*.19648;
  for(int i=1;i<=4;i++){
    float x=float(i)*2.-.6;
    float k=.19648*exp(-.117*x*x);
    c+=k*(texture(src,uv+x*dir).rgb+texture(src,uv-x*dir).rgb)*2.;
  }
  color=vec4(c,1.);
}`;
// The wide halo spans many more source texels than local bloom. In Full,
// sample a continuous Gaussian across the old footprint. The two passes
// keep the old per-axis gain (1.05179) and RMS radius (2.046 direction
// units) on the same 172 by 72 targets. All weights are compile-time constants.
const scatterFS=header+`
in vec2 uv; out vec4 color;
uniform sampler2D src;
uniform vec2 dir;
void main(){
  vec3 c=texture(src,uv).rgb;
  for(int i=1;i<=30;i++){
    float x=.25*float(i);
    vec2 d=x*dir;
    c+=exp(-.119*x*x)*(texture(src,uv+d).rgb+texture(src,uv-d).rgb);
  }
  color=vec4(c*.051186447,1.);
}`;
class Renderer {
  constructor(canvas,assets,report) {
    const g=this.g=canvas.getContext('webgl2',{alpha:false,depth:false,stencil:false,antialias:false,
        preserveDrawingBuffer:false,powerPreference:'high-performance'});
    if(!g) throw Error('WebGL 2 is required');
    this.report=report;
    const info=g.getExtension('WEBGL_debug_renderer_info');
    report(info?g.getParameter(info.UNMASKED_RENDERER_WEBGL):g.getParameter(g.RENDERER));
    this.timing=g.getExtension('EXT_disjoint_timer_query_webgl2');
    if(!g.getExtension('EXT_color_buffer_float')) throw Error('HDR buffer unavailable');
    this.vao=g.createVertexArray();
    this.geometryBytes=0;
    this.textures=[];
    this.integers=new WeakMap();
    this.cameraVersion=0;
    this.sizeVersion=0;
    this.noise=this.noiseTexture();
    this.night=this.program(quadVS,nightFS,'Sky');
    this.stars=this.program(starVS,starFS,'Stars');
    this.finish=this.program(quadVS,displayFS,'Exposure');
    this.blur=this.program(quadVS,blurFS,'Bloom');
    this.starData=assets.stars;
    this.prepareStars(Date.now());
    if(assets.terrain) this.terrain=new Landscape(this,assets.terrain,assets.aboveHorizon);
    if(typeof Curtains!=='undefined') this.lights=new Curtains(this,assets.windLab);
    this.params={};
    this.basis={};
    this.w=0; this.h=0;
  }
  program(vert,frag,name) {
    const g=this.g, id=g.createProgram();
    for(const [type,source] of [[g.VERTEX_SHADER,vert],[g.FRAGMENT_SHADER,frag]]) {
      const shader=g.createShader(type);
      g.shaderSource(shader,source); g.compileShader(shader);
      if(!g.getShaderParameter(shader,g.COMPILE_STATUS))
        throw Error(name+' — '+g.getShaderInfoLog(shader));
      g.attachShader(id,shader); g.deleteShader(shader);
    }
    g.linkProgram(id);
    if(!g.getProgramParameter(id,g.LINK_STATUS)) throw Error(name+' — '+g.getProgramInfoLog(id));
    const u={id};
    const count=g.getProgramParameter(id,g.ACTIVE_UNIFORMS);
    for(let i=0;i<count;i++){
      const {name}=g.getActiveUniform(id,i);
      u[name]=g.getUniformLocation(id,name);
    }
    return u;
  }
  noiseTexture(){
    const g=this.g, noise=g.createTexture(), data=new Uint8Array(65536);
    let s=123997;
    for(let i=0;i<data.length;i++){
      s^=s<<13; s^=s>>>17; s^=s<<5;
      data[i]=s>>>24;
    }
    this.texture(0,noise);
    g.texImage2D(g.TEXTURE_2D,0,g.R8,256,256,0,g.RED,g.UNSIGNED_BYTE,data);
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MAG_FILTER,g.LINEAR);
    g.generateMipmap(g.TEXTURE_2D);
    return noise;
  }
  mesh(array,widths,indices){
    const g=this.g,vao=g.createVertexArray(), vbo=g.createBuffer();
    this.geometryBytes+=array.byteLength+(indices?indices.byteLength:0);
    g.bindVertexArray(vao);
    g.bindBuffer(g.ARRAY_BUFFER,vbo); g.bufferData(g.ARRAY_BUFFER,array,g.STATIC_DRAW);
    const stride=widths.reduce((sum,v)=>sum+v,0);
    let offset=0;
    widths.forEach((width,i)=>{
      g.enableVertexAttribArray(i);
      g.vertexAttribPointer(i,width,g.FLOAT,false,4*stride,4*offset);
      offset+=width;
    });
    let ibo=null;
    if(indices) {
      ibo=g.createBuffer();
      g.bindBuffer(g.ELEMENT_ARRAY_BUFFER,ibo); g.bufferData(g.ELEMENT_ARRAY_BUFFER,indices,g.STATIC_DRAW);
    }
    g.bindVertexArray(null);
    return {vao,vbo,ibo,bytes:array.byteLength+(indices?.byteLength??0),
      count:indices?indices.length:array.length/stride};
  }
  setTerrain(data){
    if(data&&!this.terrain){
      this.terrain=new Landscape(this,data);
      this.terrain.resize();
    }else if(!data&&this.terrain){
      const land=this.terrain,g=this.g;
      land.release();
      for(const mesh of [land.grid,land.props]){
        g.deleteVertexArray(mesh.vao);
        g.deleteBuffer(mesh.vbo);
        if(mesh.ibo)g.deleteBuffer(mesh.ibo);
        this.geometryBytes-=mesh.bytes;
      }
      g.deleteProgram(land.u.id);
      this.terrain=null;
    }
  }
  prepareStars(ms){
    const g=this.g, points=brightStars(this.starData,ms);
    if(!this.catalog) this.catalog=this.mesh(points,[3,4]);
    else {
      g.bindBuffer(g.ARRAY_BUFFER,this.catalog.vbo); g.bufferSubData(g.ARRAY_BUFFER,0,points);
    }
    this.rotation=toJ2000(ms);
    this.nightTime=NaN;
    this.epoch=ms;
  }
  target(w,h,mips=1,format=this.g.RGBA16F){
    const g=this.g, tex=g.createTexture(), fbo=g.createFramebuffer();
    this.texture(7,tex);
    g.texStorage2D(g.TEXTURE_2D,mips,format,w,h);
    for(const key of [g.TEXTURE_WRAP_S,g.TEXTURE_WRAP_T]) g.texParameteri(g.TEXTURE_2D,key,g.CLAMP_TO_EDGE);
    // Integral sums and packed step masks are read with texelFetch only.
    const exact=format===g.R32F||format===g.R32UI;
    for(const key of [g.TEXTURE_MIN_FILTER,g.TEXTURE_MAG_FILTER]) g.texParameteri(g.TEXTURE_2D,key,exact?g.NEAREST:g.LINEAR);
    g.bindFramebuffer(g.FRAMEBUFFER,fbo);
    g.framebufferTexture2D(g.FRAMEBUFFER,g.COLOR_ATTACHMENT0,g.TEXTURE_2D,tex,0);
    this.complete();
    return {fbo,tex,w,h,bytes:w*h*(format===g.R16F?2:exact?4:8)*(mips>1?4/3:1)};
  }
  complete(){
    const g=this.g;
    if(g.checkFramebufferStatus(g.FRAMEBUFFER)!==g.FRAMEBUFFER_COMPLETE)
      throw Error('Unable to create the framebuffer');
  }
  release(target){
    if(!target)return;
    const g=this.g;
    g.deleteFramebuffer(target.fbo);
    if(target.tex){
      for(let i=0;i<this.textures.length;i++)if(this.textures[i]===target.tex)this.textures[i]=null;
      g.deleteTexture(target.tex);
    }
    if(target.color) g.deleteRenderbuffer(target.color);
    if(target.depth) g.deleteRenderbuffer(target.depth);
  }
  resize(w,h) {
    if(w===this.w&&h===this.h)return;
    const g=this.g;
    if(g.canvas.width!==w)g.canvas.width=w;
    if(g.canvas.height!==h)g.canvas.height=h;
    this.w=w;this.h=h;
    this.sizeVersion++;
    this.cameraVersion++;
    this.release(this.sky);
    this.release(this.backdrop);this.backdrop=null;
    this.allocateFrame();
    if(this.terrain) this.terrain.resize(w,h);
    this.report('canvas '+g.drawingBufferWidth+'x'+g.drawingBufferHeight+
      ' CSS '+g.canvas.clientWidth+'x'+g.canvas.clientHeight+' DPR '+window.devicePixelRatio);
  }
  allocateFrame(){
    const {w,h}=this;
    this.sky=this.target(w,h);
    const x=Math.ceil(w/5),y=Math.ceil(h/5);
    if(this.low?.w!==x||this.low.h!==y){
      this.release(this.low);this.release(this.smeared);
      this.low=this.target(x,y);
      this.smeared=this.target(x,y);
    }
    this.diffuse??=this.target(172,72);
    this.broad??=this.target(172,72);
  }
  trimPaused(){
    // Only retire scratch targets. Keep the last resolved landscape and
    // oxygen history so a resume at the same instant is pixel-identical.
    for(const key of ['sky','backdrop','low','smeared','diffuse','broad']){
      this.release(this[key]);this[key]=null;
    }
    this.terrain?.trim();
    this.lights?.trim();
  }
  bind(target){
    const g=this.g;
    g.bindFramebuffer(g.FRAMEBUFFER,target?target.fbo:null);
    const w=target?target.w:this.w,h=target?target.h:this.h;
    if(this.vw===w&&this.vh===h)return;
    g.viewport(0,0,w,h);
    this.vw=w;this.vh=h;
  }
  // All texture edits, including mipmap generation, use the same slot
  // tracking. Sampling a bound texture needs no change to the active slot.
  texture(slot,texture){
    const g=this.g;
    if(this.activeSlot!==slot){
      g.activeTexture(g.TEXTURE0+slot);
      this.activeSlot=slot;
    }
    if(this.textures[slot]!==texture){
      g.bindTexture(g.TEXTURE_2D,texture);
      this.textures[slot]=texture;
    }
  }
  integer(loc,value){
    if(this.integers.get(loc)===value)return;
    this.g.uniform1i(loc,value);
    this.integers.set(loc,value);
  }
  sample(loc,slot,texture){
    if(this.textures[slot]!==texture)this.texture(slot,texture);
    this.integer(loc,slot);
  }
  use(u){
    const g=this.g, p=this.params, b=this.basis;
    if(this.current!==u){g.useProgram(u.id);this.current=u;}
    // Uniforms persist in each linked program, including across Kp variants.
    if(u.lookV&&u.cameraVersion!==this.cameraVersion){
      g.uniform3f(u.rightV,b.ca,0,-b.sa);
      g.uniform3f(u.upV,-b.sa*b.se,b.ce,-b.ca*b.se);
      g.uniform3f(u.lookV,b.sa*b.ce,b.se,b.ca*b.ce);
      g.uniform2f(u.slope,b.slope*this.w/this.h,b.slope);
      u.cameraVersion=this.cameraVersion;
    }
    if(u.res&&u.sizeVersion!==this.sizeVersion){
      g.uniform2f(u.res,this.w,this.h);
      u.sizeVersion=this.sizeVersion;
    }
    if(u.lst)g.uniform1f(u.lst,b.lst);
    if(u.kp&&u.lastKp!==p.kp){g.uniform1f(u.kp,p.kp);u.lastKp=p.kp;}
    if(u.t)g.uniform1f(u.t,u===this.stars?(p.clock??p.t):p.t);
    if(u.field)this.sample(u.field,0,this.noise);
  }
  quad(){
    const g=this.g;
    g.bindVertexArray(this.vao); g.drawArrays(g.TRIANGLES,0,3);
  }
  smear(dst,source,x,y,filter=this.blur) {
    this.bind(dst); this.use(filter);
    this.sample(filter.src,1,source.tex);
    this.g.uniform2f(filter.dir,x,y); this.quad();
  }
  paintNight(target){
    this.bind(target);
    this.use(this.night);
    const p=this.params;
    // Kp is global. Use only a recent, time-shifted solar-wind signal for
    // this simulated quiet interval. Manual zero and unknown data stay dark.
    let strength=0,phase=0;
    if(p.quiet>0){
      phase=p.clock*.018+p.pattern[0]*TAU;
      const window=Math.max(0,.83*Math.sin(phase)+.17*Math.cos(phase*1.73)-.10);
      strength=.006*Math.sqrt(p.quiet)*window*window;
    }
    this.g.uniform4f(this.night.polar,sind(p.focus),cosd(p.focus),phase,strength);
    if(this.night.rotation!==this.rotation){
      this.g.uniformMatrix3fv(this.night.j2000,false,this.rotation);
      this.night.rotation=this.rotation;
    }
    this.quad();
  }
  // The diffuse night behind the stars only turns with the Earth. Keep it while
  // the camera and exposure rest, and repaint after an eighth of a pixel of
  // rotation, about once a second at 1440 lines. Stars still move every frame.
  drawNight(){
    const g=this.g,{sky,w,h}=this,{lst,slope}=this.basis;
    const exposure=clamp(this.params.kp,3.9,7.6); // The range used by nightFS.
    const quiet=this.params.quiet>0;
    if(this.nightCamera!==this.cameraVersion||this.nightExposure!==exposure||this.nightQuiet!==quiet){
      this.nightQuiet=quiet;
      this.nightCamera=this.cameraVersion;this.nightExposure=exposure;
      this.nightTime=NaN;
      this.paintNight(sky);
      return;
    }
    if(!this.backdrop){this.backdrop=this.target(w,h);this.nightTime=NaN;}
    if(!(Math.abs(lst-this.nightTime)<slope/(4*h))){
      this.paintNight(this.backdrop);
      this.nightTime=lst;
    }
    this.bind(this.backdrop);
    g.bindFramebuffer(g.DRAW_FRAMEBUFFER,sky.fbo);
    g.blitFramebuffer(0,0,w,h,0,0,w,h,g.COLOR_BUFFER_BIT,g.NEAREST);
    this.bind(sky);
  }
  draw(p){
    const b=this.basis, g=this.g;
    if(!this.sky)this.allocateFrame();
    this.params=p;
    if(b.az!==p.az||b.alt!==p.alt){
      b.az=p.az;b.alt=p.alt;
      b.ca=cosd(p.az); b.sa=sind(p.az); b.ce=cosd(p.alt); b.se=sind(p.alt);
      b.slope=Math.tan(24*D);
      this.cameraVersion++;
    }
    b.lst=sidereal(p.now)*D;
    if(Math.abs(p.now-this.epoch)>86400000)this.prepareStars(p.now);
    if(this.terrain) this.terrain.draw();
    this.drawNight();
    this.use(this.stars); g.bindVertexArray(this.catalog.vao);
    g.enable(g.BLEND); g.blendFunc(g.ONE,g.ONE);
    g.drawArrays(g.POINTS,0,this.catalog.count);
    g.disable(g.BLEND);
    if(this.lights){
      if(p.kp>0)this.lights.draw();
      else this.lights.clearSky();
    }
    this.smear(this.low,this.sky,3/this.w,0);
    this.smear(this.smeared,this.low,0,3/this.h);
    const wide=p.full?(this.scatter??=this.program(quadVS,scatterFS,'Scattered light')):this.blur;
    this.smear(this.diffuse,this.smeared,.012,0,wide);
    this.smear(this.broad,this.diffuse,0,.028,wide);
    this.bind(null); this.use(this.finish);
    this.sample(this.finish.radiance,1,this.sky.tex);
    this.sample(this.finish.bloom,2,this.smeared.tex);
    this.sample(this.finish.scattered,5,this.broad.tex);
    if(this.lights&&p.kp>0)this.sample(this.finish.irradiance,4,this.lights.reflection.tex);
    const haveLand=!!this.terrain?.visible;
    this.integer(this.finish.haveLand,haveLand);
    this.sample(this.finish.landscape,3,haveLand?this.terrain.cache.tex:this.noise);
    this.quad();
  }
}
