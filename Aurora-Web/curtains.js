'use strict';
// A curtain is a folded track of incoming particle flux in a horizontal plane.
// Coordinates in km, magnetic direction fixed to the landscape. Two integration
// methods consume the same tracks to make their cost and appearance comparable.
const atmospheric=`
const float radiusEarth=6371.;
const float floorH=110.;
// Local IGRF-14 field at Vatnsnes, 110 km, 2026-12-21. Follow the field
// upwards in east/north coordinates, opposite B=(11781,-2208,48948) N/E/down.
const vec2 drift=vec2(.04511,-.24069);
const float extent=720.;
float gauss(float y){return exp(-y*y);}
// Oxygen and the prompt nitrogen border respond to the same precipitation
// on very different timescales. The upper red layer is integrated separately.
vec3 redOxygen(float h,float energy,float softness){
  float power=kp/9.;
  float high=gauss((h-212.+energy*11.)/60.);
  return vec3(.86,.094,.14)*high*(.005+.058*power*power)*(.17+softness);
}
vec3 emission(float h,float energy,float softness,float ribbon,float prompt){
  #if defined(QUIET) || defined(WEAK)
  const float storm=0.;
  #elif defined(INTENSE)
  const float storm=1.;
  #else
  float storm=smoothstep(3.9,7.6,kp);
  #endif
  // Normalized hardness, not keV. The green core at z=2 peaks at 114 km
  // for the midrange spectrum. Harder precipitation reaches deeper layers.
  float z=h-(120.+(softness-.5)*(13.-3.*storm)-16.*energy);
  // Both line profiles are below the smallest float past this height.
  if(z>104.&&softness<=1.){
    float mantle=exp(-(z-8.)/(15.+26.*softness));
    vec3 green=mix(vec3(.21,.91,.34),vec3(.43,1.,.115),energy);
    green=mix(vec3(.36,1.,.54),green,smoothstep(1.6,5.2,kp));
    vec3 tint=mix(green,vec3(.12,.68,.41),.78);
    tint=mix(tint,mix(vec3(.078,.69,.245),vec3(.235,.98,.083),energy),storm*.81);
    return tint*mantle*(.39+.62*softness);
  }
  float bottom=smoothstep(-2.-storm,6.+2.*storm,z);
  float core=gauss((z-2.)/(z<2.?2.16+.86*storm:4.6+softness*3.+storm*2.));
  float mantle=bottom*exp(-max(0.,z-8.)/(15.+26.*softness));
  float surge=smoothstep(.62,.98,energy+.07*storm*ribbon);
  float border=max(surge,.46*storm*smoothstep(1.2,2.35,prompt));
  float edge=gauss((z+1.1)/2.94)*border*smoothstep(.58-.42*storm,1.43-.15*storm,ribbon);
  vec3 green=mix(vec3(.21,.91,.34),vec3(.43,1.,.115),energy);
  green=mix(vec3(.36,1.,.54),green,smoothstep(1.6,5.2,kp));
  vec3 tint=mix(green,vec3(.12,.68,.41),.78*smoothstep(8.,73.,z));
  vec3 tip=mix(green,vec3(.94,1.,.79),surge*smoothstep(.17,.85,softness));
  tip=mix(tip,mix(vec3(.16,.83,.106),vec3(.91,1.,.61),.17+.69*surge),storm);
  tint=mix(tint,mix(vec3(.078,.69,.245),vec3(.235,.98,.083),energy),storm*.81);
  vec3 oxygen=tip*core*mix(ribbon*(.77+1.55*energy),.22+.74*ribbon,storm)
              +tint*mantle*(.39+.62*softness);
  return oxygen + mix(vec3(1.23,.28,.78),vec3(1.22,.26,.66),storm)*edge*prompt;
}
float exposure(){
  // Artistic response to the planetary index. Local visibility is intermittent.
  float response=.118+.882*pow(smoothstep(2.05,7.85,kp),1.46);
  return .092*pow(kp,1.06)*response;
}
`;
const arcVS=windLab=>header+atmospheric+(windLab?'#define WIND_LAB\n':'')+`
uniform int layers;
uniform bool flatMap;
// Resting bearing (degrees), and its horizontal direction. Camera motion only
// changes projection, never the footprint or the oxygen left by a moving fold.
uniform vec3 home;
#ifdef WIND_LAB
uniform vec3 windShape; // precipitation gain, sheet width, lateral offset in km
uniform vec4 windFlow;  // steady flux, thermal fraction offset, compression, By shear
#endif
uniform bool forwardOnly;
uniform float seconds;
uniform vec4 stages;     // growth, onset flash, expansion, recovery
uniform vec4 onset;      // origin (km), favored direction, reach (km), amplitude
uniform vec4 evolution;  // poleward displacement, secondary burst, pre-onset dip, winding
out vec3 activity;
out float across;
out float heightKm;
out vec2 world;
out float density;
out float structure;
uniform vec4 pattern;
// Coordinates along/across each curtain. A broad bend moves slowly while the
// luminous front travels along the bend. Keep the foreground folds connected.
vec2 track(float u,float i,float p,float time,vec4 phase){
  float run=u+time*(.72+.29*i);
  float arc=run*.0097+phase.x+.57*sin(.051*time+phase.z);
  float slope=run*.021+phase.y+.47*sin(.095*time+arc);
  float r=(68.+34.*p)*sin(arc)+21.*sin(slope)+11.*sin(time*.039+phase.w);
  float kink=run*.043+.71*sin(slope)+phase.z-.131*time;
  float waveHeight=(4.2+12.*p)*(.25+.75*wave(slope+.16*time));
  r+=waveHeight*sin(kink)+2.3*sin(kink*2.31+.23*time+phase.z);
  return vec2(u+waveHeight*.48*cos(kink),r);
}
vec2 curve(float u,float i,float p,float time,vec4 phase,vec2 pivot,float turn){
  vec2 at=track(u,i,p,time,phase);
  // Rotate the footprint, not the projected pixels. Close to the moving
  // centre, two sections can double back and shine through one another.
  vec2 delta=at-pivot;
  float theta=turn*exp(-dot(delta,delta)/(4900.+4600.*p));
  float c=cos(theta),s=sin(theta);
  vec2 flow=pivot+mat2(c,s,-s,c)*delta;
  float ripple=flow.x*.026+flow.y*.017+phase.w-.15*time;
  flow.y+=(2.+4.*p)*sin(ripple+.81*sin(1.8*ripple+.27*time));
  float eddy=u*.087+phase.y+.25*time+1.7*sin(ripple+.28*time);
  float sweep=(1.7+5.6*p)*(.24+.76*wave(ripple*1.3-.21*time));
  flow+=sweep*vec2(.79*cos(eddy),sin(eddy));
  return flow;
}
// During a breakup a broad oblique arc can roll into a spiral, open out and
// stretch back towards the horizon. Keep the pivot in geographic coordinates.
vec2 surgeTrack(float u,float time,vec4 phase,float hand,float episode,float centre){
  float distanceKm=274.+39.*sin(.046*time+phase.w)+54.*(.5-episode);
  float a=hand*(u-centre);
  float tilt=.74+.41*sin(phase.y+.057*time);
  float pocket=wave(phase.z+.074*time+.48*sin(.137*time+phase.x)+.64*(episode-.5));
  // Twist arrives after the leading flash. Only some events wind up into
  // a full spiral. Its natural motion continues throughout the expansion.
  float winding=evolution.w;
  pocket+=winding*(1.-pocket);
  float depth=18.+24.*sin(a*.012+phase.z+time*.046)+7.*sin(a*.035+phase.w-.18*time);
  vec2 delta=vec2(a,depth-tilt*a);
  float angle=(.83+5.18*pocket)*(.74+.43*episode)
             *exp(-dot(delta,delta)/(12900.+9300.*episode+8700.*pocket));
  float eddy=.067*a-.31*time+phase.z+1.4*sin(.024*a+.15*time);
  // Turn the small eddy in the local frame of the fold. The smooth
  // underlying arc still determines the winding radius.
  delta+=vec2(5.9*cos(eddy),7.6*sin(eddy))*(.36+.65*wave(phase.z+.016*a+.083*time));
  vec2 bend=mat2(cos(angle),sin(angle),-sin(angle),cos(angle))*delta;
  return vec2(centre+hand*bend.x,distanceKm+bend.y);
}
// Only some crests of a travelling wave light up. The choice belongs to
// the crest for its whole run and changes where the wave is dark, so
// nothing switches on or off on screen.
float chosen(float x,float seed,float share){
  float crest=floor((x+.5*pi)/tau);
  return step(1.-share,n(vec2(crest,floor(seed*251.))));
}
void strip(vec2 pos,vec2 side,float base,float width){
  #ifdef WIND_LAB
  base*=windShape.x;
  width*=windShape.y;
  pos+=windShape.z*vec2(home.z,-home.y);
  #endif
  float spread=2.*(float(gl_InstanceID%layers)+.5)/float(layers)-1.;
  float edge=float(gl_VertexID&1);
  heightKm=mix(78.,328.,edge);
  across=flatMap ? 2.*edge-1. : spread;
  world=pos+side*width*across*2.15;
  if(flatMap) {
    density=base/width;
    // Hardware clip distant rear triangles before shading the atlas.
    gl_Position=vec4(world/extent,forwardOnly ? .90-dot(world,home.yz)/1160. : 0.,1.);
  }else{
    vec2 xz=world+drift*(heightKm-floorH);
    vec3 point=vec3(xz.x,heightKm-dot(xz,xz)/(2.*radiusEarth),xz.y);
    density=base*gauss(2.15*spread)*2.43/float(layers);
    gl_Position=project(point);
  }
}
void main(){
  float p=kp/9.;
  int strand=gl_InstanceID/layers;
  // Omit the remote rear arc, preserving the random sequence and
  // indices of the overhead filaments. Band 4 can cross the zenith.
  int band=max(strand-2,0);
  if(forwardOnly && band>=5)band++;
  float u=(float(gl_VertexID>>1)/4096.-.5)*1290.;
  float i=float(band);
  // Separate starting shapes, orientation, eddy centres and travel speeds.
  // All samples of one strip, including its tangent, share the same phases.
  vec4 rnd=fract(pattern+i*(vec4(.318,.677,.283,.513)+pattern.wxyz*.71));
  vec4 phase=rnd*tau;
  float time=t*(.81+.36*rnd.w);
  float theta=home.x+(rnd.w-.5)*10.;
  float range=317.-52.*p;
  float gain=1.;
  if(band==1){range=393.+21.*p;theta+=23.;gain=.008+.115*smoothstep(.24,.84,p);}
  if(band==2){range=184.-195.*p;theta-=22.;gain=.77*smoothstep(.21,.85,p);}
  if(band==3){range=508.-98.*p;theta-=38.;gain=.081*smoothstep(.45,.95,p);}
  if(band==4){range=239.-277.*p;theta-=156.;gain=.73*smoothstep(.41,.94,p);}
  if(band==5){range=266.-78.*p;theta-=212.;gain=.58*smoothstep(.43,.93,p);}
  float centre=85.*sin(phase.y+.064*time)+41.*sin(phase.z-.097*time);
  if(band==0)centre*=.46;
  vec2 pivot=track(centre,i,p,time,phase);
  float fold=wave(phase.w+.156*time+.8*sin(phase.y+.098*time));
  float turn=(.45+p*2.28)*(.51+.85*fold)*(rnd.z<.5?-1.:1.);
  vec2 pos=curve(u,i,p,time,phase,pivot,turn);
  vec2 tangent=curve(u+1.,i,p,time,phase,pivot,turn)
              -curve(u-1.,i,p,time,phase,pivot,turn);
  float storm=smoothstep(3.9,7.6,kp);
  float activityScale=smoothstep(1.1,5.8,kp);
  float opened=stages.z;
  float retreat=stages.w;
  float secondary=evolution.y;
  // Long, unequal quiet and active intervals in the same Kp setting.
  // Parents and their two offshoots share this phase and the tangent.
  float cycle=.023*time+phase.w*7.;
  float episode=mix(.5,smoothstep(.13,.87,n(vec2(cycle,phase.x*7.))),.67);
  float origin=onset.x;
  if(band==0 && storm>0.){
    float pivotU=64.*sin(phase.y+time*.043)+26.*sin(phase.x+time*.071);
    // Ignite near the travelling spiral. Only the light sees the event's
    // randomized origin, so the geometry cannot jump between substorms.
    origin=mix(origin,pivotU,.8*storm);
    float hand=rnd.x<.57 ? 1. : -1.;
    pos=mix(pos,surgeTrack(u,time,phase,hand,episode,pivotU)-vec2(0.,range),storm);
    vec2 slope=surgeTrack(u+1.,time,phase,hand,episode,pivotU)-surgeTrack(u-1.,time,phase,hand,episode,pivotU);
    tangent=mix(tangent,slope,storm);
  }
  if(band==0){
    // A thin, gently curved growth arc first drifts equatorward. The
    // breakup initially lights this arc, then releases the larger folds.
    float bend=.008*u+phase.y+.037*time;
    float kink=.026*u+phase.z-.082*time;
    vec2 quiet=vec2(u,31.*sin(bend)+6.*sin(kink));
    vec2 slope=2.*vec2(1.,.248*cos(bend)+.156*cos(kink));
    float settle=activityScale*.74*(1.-opened)*(.99-.57*retreat);
    pos=mix(pos,quiet,settle);
    tangent=mix(tangent,slope,settle);
    pos.y+=(24.+28.*p)*evolution.x-(12.+13.*p)*stages.x;
  }
  if(band>=6){
    // Local precipitation fans around the magnetic zenith. The rays converge
    // in perspective, so looking away still reveals the same overhead folds.
    float index=i-6.;
    float a=phase.x*.085+pattern.y*3.6+.15*sin(.073*time+phase.y);
    mat2 rotate=mat2(cos(a),sin(a),-sin(a),cos(a));
    float offset=(index-1.5)*11.+6.*sin(.104*time+phase.z);
    vec2 centreLine=drift*floorH+rotate*(pos*.175+vec2(0.,offset));
    vec2 normal=rotate*vec2(-tangent.y,tangent.x)*inversesqrt(dot(tangent,tangent)+.08);
    float train=wave(.032*u+.25*time+phase.x);
    float activeFold=wave(.16*time+phase.y+.82*sin(.012*u+phase.w));
    float tuft=fBm(vec2(u*.051-time*.15,phase.z+time*.06));
    float falloff=1.-smoothstep(280.,615.,abs(u));
    float strength=smoothstep(5.6,8.9,kp)*falloff*(.028+.22*activeFold)*tuft*tuft;
    strength*=.024+onset.w*(opened*opened+.57*secondary+.15*retreat*train);
    structure=.28+.37*train;
    activity=vec3(u*.4+time, .33+.3*train,.56+.21*tuft);
    strip(centreLine,normal,strength,.96+2.15*tuft);
    return;
  }
  // A neighbouring strand can split off before onset. Close the gap as
  // the initial flash arrives. Keep the precursor on the same bend.
  float split=0.;
  if(strand<2){
    float j=float(strand);
    float arg=u*.013+time*.079+phase.z+3.51*j;
    float branch=wave(arg);
    float gap=(j<.5?38.:-68.)*(.48+.52*opened+.76*evolution.x);
    float slide=.011*u+time*.057+phase.x;
    if(strand==1){
      split=stages.x*(1.-opened)*smoothstep(3.1,5.8,kp)*smoothstep(.88,1.12,onset.w);
    }
    float closeIn=1.-stages.y;
    pos+=mix(vec2(15.*sin(slide),(.1+.85*branch)*gap),
             vec2(0.,-(26.+6.*branch)*closeIn),split);
    tangent+=2.*mix(vec2(.165*cos(slide),.85*.0065*cos(arg)*gap),
                    vec2(0.,-.039*cos(arg)*closeIn),split);
    gain=(.006+.18*branch*branch*branch)*smoothstep(.085,.62,p)*(.94-.36*j);
    i=6.2+j;
  }
  float angle=radians(theta);
  mat2 basis=mat2(cos(angle),-sin(angle),sin(angle),cos(angle));
  #ifdef WIND_LAB
  // Shear the sheet locally. Its two-point tangent spans two km.
  // Keep the overhead fan anchored to the magnetic zenith.
  pos.y+=windFlow.w*u-27.*windFlow.z;
  tangent.y+=2.*windFlow.w;
  #endif
  pos=basis*(pos+vec2(0.,range));
  // At a hairpin the tangent can reverse in a single frame. Let the normal
  // shrink smoothly near zero so the ribbon cannot jump between its two sides.
  vec2 side=basis*vec2(-tangent.y,tangent.x)*inversesqrt(dot(tangent,tangent)+.082);
  // Light can run along an otherwise nearly stationary arc. A second packet
  // travels in the opposite direction. The upper veil changes more slowly.
  float q=u+53.*i+173.*rnd.z;
  float ride=q+time*(.9+1.23*rnd.y);
  float flow=fBm(vec2(ride*.013,29.7*i+phase.x+time*.029));
  float front=ride*.024+1.65*flow+phase.y-time*(.194+.17*rnd.x);
  float echo=ride*.041+phase.w+.217*time+.82*sin(.029*ride+.19*time);
  float crest=pow(wave(front),4.);
  float glint=pow(wave(echo),6.)*(.23+.77*wave(.051*ride+phase.x-.44*time));
  float wavelet=fBm(vec2(q*.069-.2*time,phase.y+time*.06));
  // A fast packet excites a short stretch inside a broad traveling wave.
  float packet=q*.064+phase.x+.81*flow-time*(.42+.2*rnd.z)+.74*sin(echo);
  float counter=wave(.096*q+.36*time+phase.z+1.21*flow);
  float flare=pow(wave(packet),4.)*smoothstep(.15,.72,wavelet)*chosen(packet,rnd.x,.55)
             +.49*pow(counter,6.)*(.27+.73*glint);
  float wake=wave(packet+1.72*(1.-storm))*(.41+.59*flow);
  float soft=sat(.39+.21*sin(ride*.015+phase.x+.04*time)+.54*(flow-.5)+.17*crest+.21*wake);
  float energy=sat(p*(.21+.31*flow+.105*fold+.29*crest+.24*glint+.65*flare));
  pos+=side*((.42+1.22*p)*sin(ride*.158+2.5*wavelet+.26*time)+6.8*(wavelet-.5)*p);
  float tail=(1.-smoothstep(345.,636.,abs(u)))*(1.-smoothstep(543.,692.,max(abs(pos.x),abs(pos.y))));
  float pulse=wave(.012*ride+phase.w+.075*time+1.37*flow);
  float development=smoothstep(2.14,5.96,kp);
  float patchCentre=centre+19.*sin(phase.x+.048*time);
  float region=gauss((u-patchCentre)/(13.+kp*9.+183.*development));
  float neighbour=gauss((u+157.+73.*sin(time*.026+phase.y))/(49.+54.*development));
  float lull=.5+.5*wave(.072*time+phase.w+.46*sin(time*.113+phase.x));
  float visibility=.012+(.45+.83*lull)*region+.095*(1.-.5*lull)*neighbour;
  float openSky=smoothstep(.07,.83,pulse*.62+flow*.38);
  float gate=mix(visibility,.076+.93*openSky,development);
  float rolling=.26+1.13*crest+.91*glint+.29*pulse;
  float breathing=.81+.19*sin(.51*time+phase.z+.65*sin(front));
  float base=gate*gain*tail*rolling*(.28+.78*flow)*(.69+1.25*flare+.68*wake+.35*wavelet)*breathing;
  // Secondary sheets become fine luminous edges only during a local breakup.
  float leader=strand==2 ? 1. : 0.;
  if(band==2||band>=4)leader=.81;
  float ribbon=mix(.055,.23+.37*soft,leader)+.47*crest+.39*glint+.97*flare;
  if(leader<.1){
    base*=.16+1.07*openSky*openSky;
    energy*=.68;
    ribbon*=.38;
  }
  float width=mix(5.8,2.38,p)*(.48+soft*.78+wavelet*.24)*(1.74-.74*leader);
  if(storm>0.){
    float swell=fBm(vec2(q*.018-time*.125,phase.x+time*.047));
    float surge=fBm(vec2(q*.033-.17*time,phase.w+.07*time+i));
    float open=smoothstep(.23,.76,.56*swell+.44*flow);
    if(strand==2){
      float banding=(.53+1.14*open)*(.45+.64*crest+.52*glint+.53*surge);
      float reach=.39+1.23*smoothstep(110.,385.,length(pos));
      base=mix(base,banding*reach*(.36+.57*wake+.43*flare)*tail*(.65+.76*episode),storm);
      width=mix(width,2.92+5.1*(1.-open)+2.83*wavelet,storm);
      energy=mix(energy,sat(.25+.31*swell+.18*flow+.59*(surge-.34)+.13*crest+.43*flare),storm);
      // Pink light is confined to the passing packet. A quiet fold can
      // still have a luminous green rim and a trailing, diffuse mantle.
      ribbon=mix(ribbon,.22+.45*open+.39*glint+.29*surge+.81*flare,storm);
    }else{
      float veil=strand<2?(.48+1.23*open)*(1.54-episode):band==2?.09+.25*open:.24+.46*open;
      base*=mix(1.,veil,storm);
      width*=1.+storm*.91;
    }
  }
  float along=u-origin;
  float distanceKm=abs(along)*mix(1.5,.86,smoothstep(-32.,32.,along*onset.y));
  float delta=distanceKm-onset.z;
  if(kp>3.1 && leader>.5){
    // Transient trains of bright knots on short sections of a curtain.
    // Along-track spacing and speed are approximate before the arc folds.
    float travel=(rnd.y<.5?-1.:1.)*(1.1+.2*rnd.z)*seconds;
    float waveNo=tau/(36.+21.*rnd.w);
    float envelope=n(vec2(q*.0064+phase.w,phase.z+.091*seconds));
    float group=smoothstep(.46,.87,envelope)*smoothstep(3.1,6.2,kp)
               *sat(.16+stages.x+opened+.49*retreat);
    float node=wave((q-travel)*waveNo+phase.y+1.65*wavelet+.42*sin(front));
    float bead=group*pow(node,3.);
    float curl=sin(q*.31+seconds*.5+phase.x+wavelet*3.);
    // Folds roll up in sequence behind the two unequal fronts. Keep
    // the existing cluster envelope and maximum displacement.
    float roll=strand==2 ? sat(stages.y+opened) : 0.;
    float rolled=1.-roll*smoothstep(-12.,0.,delta);
    pos+=side*(2.6*bead+1.26*group*rolled*curl);
    width*=1.-.34*bead;
    base*=1.-.46*group+1.63*bead;
    energy=sat(energy+.18*bead-.085*group);
    ribbon+=.44*bead;
    // A short dispersed packet lights up low, then climbs along the
    // field as softer particles arrive. Use the existing moving knot train.
    if(opened>0.){
      float beat=seconds*(.33+.17*rnd.w)+phase.z+.004*q+.19*flow;
      float age=fract(beat);
      float flame=opened*group*smoothstep(0.,.055,age)*(1.-smoothstep(.27,.44,age))
                 *step(.8,n(vec2(floor(beat),floor(rnd.z*251.)+7.*float(band))));
      float rise=smoothstep(.055,.34,age);
      energy=mix(energy,.99-.82*rise,flame);
      soft=mix(soft,.23+.66*rise,flame);
      base*=1.+.82*flame;
      ribbon+=.38*flame*(1.-rise);
    }
  }
  // Breakup starts on one stretch. Two unequal fronts travel along the
  // original arc, followed by the flanking curtains and the overhead fan.
  float reached=1.-smoothstep(-16.,55.,delta);
  float edge=gauss(delta/34.)*(1.-smoothstep(430.,570.,onset.z));
  float central=gauss(along/(68.+178.*activityScale));
  // A weak event can still brighten locally. Confine its fronts as well
  // as its core, without dimming the quiet sky or changing event times.
  float spread=smoothstep(1.1,5.,kp);
  float excitation=mix(.30,1.,spread)*mix(.055+.945*central,1.,spread);
  float strength=onset.w*excitation;
  float lead=stages.y*(.50*reached+.78*edge);
  float growth=stages.x*gauss(along/96.);
  float activeArc=opened*(.22+.78*reached);
  float residual=0.,contrast=1.;
  if(retreat>0.){
    // Drift at 80 m/s along the arc. Each patch keeps its own clock near
    // its centre, with a smooth handoff where adjacent patches meet.
    float at=.021*(u-.08*seconds)+phase.y;
    float cloud=n(vec2(at,i*3.7+phase.w));
    float cell=floor(at)+smoothstep(.23,.77,fract(at));
    float offset=.382*cell+phase.x+i;
    float beat=.193*seconds+offset+.185*sin(.447*seconds+7.13*offset);
    // Typically 3–5 s bright, with a soft dip averaging 0.8 s.
    float lit=smoothstep(.018,.136,abs(fract(beat)-.5));
    residual=retreat*smoothstep(.21,.78,cloud)*(.16+.69*lit);
    // Black aurora is a local deficit in incoming flux. Some dark patches
    // have a bright neighbour moving with them on one side.
    float d=fract(.0125*(u-.9*seconds)+phase.z+.35*cloud)-.5;
    float shadow=(1.-smoothstep(.018,.073,abs(d)))*smoothstep(.2,.48,cloud);
    float twin=(1.-smoothstep(.009,.045,abs(d-.091)))*smoothstep(.57,.8,cloud);
    contrast+=retreat*activityScale*(.42*twin-.93*shadow);
  }
  if(strand==2){
    float pearls=pow(wave(.135*along+.19*seconds+1.7*flow),3.);
    float echoFlash=secondary*gauss((along+.38*origin)/115.);
    float flareAt=lead+opened*.46*edge+.83*echoFlash;
    float rest=mix(.81,.092,activityScale)*(.88+.12*flow);
    float quiet=rest*(1.+growth*(.37+1.64*pearls))*(1.-evolution.z*.41);
    quiet*=mix(1.,.22+1.29*openSky,activityScale);
    float activeFlow=strength*(activeArc+.47*residual+.39*echoFlash);
    base*=quiet+activeFlow+strength*lead;
    // A moving supply of particles is visible even where the underlying
    // curtain has a gap. At low Kp only a small region joins the expansion.
    float ignition=flareAt*(1.52+1.08*wavelet)+.28*stages.y*central;
    float supply=activeArc*(.16+.65*crest+.29*wavelet)+.32*residual;
    float supplyScale=mix(3.35,.78,smoothstep(2.1,6.,kp));
    base+=tail*strength*supplyScale*(ignition+supply*central);
    float sharp=sat(growth*.27+excitation*(activeArc+flareAt));
    energy=sat(energy*(1.-activityScale*.57*(1.-sharp))+.5*excitation*flareAt*sqrt(p));
    ribbon=ribbon*mix(.48,1.,sharp)+.55*excitation*flareAt;
    width*=1.+1.48*residual-.23*sharp;
  }else{
    float follow=opened*smoothstep(.05,.92,opened);
    float local=band==0?reached:1.;
    base*=.075+strength*(follow*(.18+.91*local)+.75*residual+.74*secondary);
    energy*=.59+.41*follow;
    width*=1.+1.3*retreat;
    if(split>0.){
      float narrow=split*(1.-stages.y)*gauss(along/132.);
      width=mix(width,1.45+.6*wavelet,split);
      ribbon=mix(ribbon,.92,narrow);
      base+=tail*narrow*(.052+.13*flow);
    }
  }
  #ifdef WIND_LAB
  // The steady arc can respond to wind without advancing the substorm
  // clock. Let the breakup take over as the moving front arrives.
  if(strand==2){
    float steady=1.-smoothstep(0.,.8,stages.y+opened+.6*retreat);
    base+=windFlow.x*steady*smoothstep(.9,4.9,kp)*tail*region*(.32+.66*flow+.34*crest);
  }
  energy=sat(energy-.44*windFlow.y);
  soft=sat(soft+.91*windFlow.y);
  #endif
  // Fade out the rear before rasterization in world space. Keep a
  // margin behind the observer for field tilt and the magnetic zenith.
  float forward=dot(pos,home.yz);
  base*=contrast*(forwardOnly?smoothstep(-82.,-24.,forward):1.);
  structure=ribbon;
  activity=vec3(q+time*1.27,energy,soft);
  strip(pos,side,base,width);
}`;
const arcFS=header+atmospheric+`
uniform float seconds;
in vec3 activity;
in float across;
in float heightKm;
in vec2 world;
in float density;
out vec4 color;
uniform bool flatMap;
in float structure;
void main(){
  // Fine rays exist in local surges on one ribbon only. Neighbouring folds
  // no longer share a screen-wide mask or flare in unison.
  float q=activity.x;
  float speed=t*.73;
  float pocket=n(vec2(q*.044-speed*.3,42.+speed*.1));
  float fine=n(vec2(q*.367+.46*sin(q*.077-speed*.39),speed*.21+38.1));
  float rays=n(vec2(q*.137+fine*.35+speed*.48,speed*.095));
  float detail=(.24+.76*smoothstep(.24,.84,activity.y))*smoothstep(.18,.85,pocket);
  float intensity=density*(1.+detail*(1.43*(rays-.5)+.53*(fine-.5)));
  float storm=smoothstep(3.9,7.6,kp);
  float train=n(vec2(q*.053-.16*t,activity.z*4.+t*.05));
  float thread=n(vec2(q*.193+t*.2+.75*train,activity.y+t*.09));
  // A brief counter-propagating disturbance, confined to the bright fold.
  float waveTrain=n(vec2(q*.17+seconds*.3+train,.12*seconds+17.*activity.z));
  float group=smoothstep(.56,.84,pocket)*smoothstep(.38,.96,activity.y);
  float current=(.17+1.46*smoothstep(.11,.91,train))*(.29+1.19*thread+.23*fine);
  current*=1.+1.1*group*(waveTrain-.5);
  // Leave the growth arc smooth. Fine rays resolve only in energized folds.
  intensity=mix(intensity,density*mix(1.,current,.12+.88*smoothstep(.24,.67,activity.y)),storm);
  if(flatMap){
    float ripple=n(world*.039+vec2(speed*.062,-speed*.084));
    float crossSection=across*2.15+.53*(ripple-.5);
    intensity*=gauss(crossSection)*.5642*(.7+.60*ripple);
    color=intensity*vec4(1.,activity.yz,structure);
  }else{
    float air=smoothstep(.013,.23,heightKm/length(vec3(world,heightKm)));
    color=vec4(exposure()*intensity*air*(emission(heightKm,activity.y,activity.z,structure,1.)
          +redOxygen(heightKm,activity.y,activity.z)),0.);
  }
}`;
// A fixed footprint on the Earth, independent of camera, zoom and resolution.
// RGB are smoothed flux and its energy/softness moments. A is the longer-lived
// red oxygen source, spatially broader and less sensitive to hard electrons.
const responseFS=header+`
in vec2 uv;out vec4 color;
uniform sampler2D flux,previous;
uniform vec2 response;
void main(){
  vec4 history=texelFetch(previous,ivec2(gl_FragCoord.xy),0);
  vec3 incident=texelFetch(flux,ivec2(gl_FragCoord.xy),1).xyz;
  color=vec4(mix(history.rgb,incident,response.x),history.w);
  if(response.y>0.){
    vec3 upper=textureLod(flux,uv,4.5).xyz;
    float red=upper.x*.55+1.05*upper.z-.52*upper.y;
    color.w=mix(history.w,red,response.y);
  }
}`;
// Flux is nonnegative. A 4x4 box average times 16 bounds its brightest
// input. Reuse the existing mip and leave room for FP16 rounding below
// the 0.00001 emission threshold. Test afterglow separately at native size.
const occupancyFS=header+`
uniform sampler2D flux,afterglow;
out vec4 color;
void main(){
  ivec2 origin=ivec2(gl_FragCoord.xy)*16;
  float peak=0.;
  for(int y=0;y<4;y++)for(int x=0;x<4;x++)
    peak=max(peak,16.*texelFetch(flux,origin/4+ivec2(x,y),2).x);
  if(kp>2.8){
    for(int y=0;y<8;y++)for(int x=0;x<8;x++){
      vec4 mem=texelFetch(afterglow,origin/2+ivec2(x,y),0);
      peak=max(peak,mem.w>0.?1.:mem.x);
    }
  }
  color=vec4(peak<.000008?0.:1.);
}`;
// Integral image of occupied cells. Sums of at most 16384 are exact in R32F.
const sumFS=header+`
uniform sampler2D cells;
uniform bool column;
out vec4 color;
void main(){
  ivec2 p=ivec2(gl_FragCoord.xy);
  float count=0.;
  int stop=column?p.y:p.x;
  for(int i=0;i<=stop;i++){
    ivec2 q=column?ivec2(p.x,i):ivec2(i,p.y);
    count+=texelFetch(cells,q,0).r;
  }
  color=vec4(count);
}`;
const shellGLSL=`
float intersectShell(float y,float altitude) {
  float v=radiusEarth*y;
  return (2.*radiusEarth+altitude)*altitude/(sqrt(v*v+(2.*radiusEarth+altitude)*altitude)+v);
}
`;
// One bit per six integration steps, shared by an 8 x 8 screen tile.
// Bound all ray directions in the tile including partial tiles at screen edges.
const maskFS=header+atmospheric+shellGLSL+`
precision highp int;
uniform sampler2D occupied;
out highp uint color;
float countAt(ivec2 pos){
  return texelFetch(occupied,max(pos,ivec2(0)),0).r*float(min(pos.x,pos.y)>=0);
}
float curveAt(float a){ return a*(.52+.48*a); }
void main(){
  vec3 w=ray(gl_FragCoord.xy*(16./res)-1.);
  // Normalization cannot grow offsets from a viewing plane at unit distance.
  float eps=length(8.01*slope/res)+.00001;
  float lo=max(.046,w.y-eps),hi=min(1.,w.y+eps);
  if(hi<=.046){color=0u;return;}
  vec2 a=vec2(intersectShell(hi,88.),intersectShell(lo,88.));
  vec2 b=min(vec2(1018.),vec2(intersectShell(hi,319.),intersectShell(lo,319.)));
  vec2 axis=w.xz-drift*w.y;
  // Bound the curvature term per km by abs(drift)*1018/6371. Direction
  // uncertainty contributes at most 1.30 times the angular error in km.
  vec2 rate=abs(axis)+vec2(.008,.04);
  float span=length(axis)+eps*1.25;
  float top=(b.y-a.x)*span*1.07/168.;
  bool history=kp>2.8;
  uint bits=0u;
  for(int k=0;k<28;k++){
    // A history sample can straddle the start of a block by up to 7
    // steps. The two enclosing shells bound the distance for every pixel.
    float s0=max(0.,float(k*6)-(history?7.01:0.))/168.;
    float s1=float((k+1)*6)/168.;
    float nearD=mix(a.x,b.x,curveAt(s0)),farD=mix(a.y,b.y,curveAt(s1));
    float midD=.5*(nearD+farD);
    vec3 p=w*midD;
    float h=p.y+dot(p.xz,p.xz)/(2.*(radiusEarth+p.y));
    vec2 centre=p.xz-drift*(h-floorH);
    vec2 radius=.5*(farD-nearD)*rate+1.30*eps*farD+.04;
    float maxH=hi*farD+farD*farD*(1.-hi*hi)/(2.*(radiusEarth+hi*farD));
    float lod=log2(max(1.,top*(.52+.96*s1)))+3.45*smoothstep(107.,180.,maxH);
    // Include both bilinear taps on the coarsest possible mip. Finer taps
    // lie in the same parent texels. History starts at half resolution.
    float tileSize=exp2(max(history?1.:0.,ceil(lod+.001)))/16.;
    float scale=(128./1440.)/tileSize;
    vec2 low=floor(floor((centre+extent-radius)*scale-.5)*tileSize);
    vec2 high=ceil((floor((centre+extent+radius)*scale-.5)+2.)*tileSize)-1.;
    low=clamp(low,vec2(0.),vec2(127.));high=clamp(high,vec2(0.),vec2(127.));
    ivec2 q=ivec2(low)-1,r=ivec2(high);
    if(countAt(r)-countAt(ivec2(q.x,r.y))-countAt(ivec2(r.x,q.y))+countAt(q)<.5)continue;
    bits|=1u<<uint(k);
  }
  color=bits;
}`;
const volumeFS=mode=>header+'#define '+mode+'\n'+atmospheric+shellGLSL+`
#if defined(QUIET) || defined(WEAK) || defined(SPARSE)
  #define MASKED
  precision highp int;
#endif
in vec2 uv; out vec4 color;
uniform sampler2D flux,afterglow;
uniform highp usampler2D blocks;
uniform vec4 pattern;
void main(){
  vec3 w=ray(uv*2.-1.);
  if(w.y<=.046){color=vec4(0.);return;}
  float start=intersectShell(w.y,88.);
  float end=min(1018.,intersectShell(w.y,319.));
  if(start>=end){color=vec4(0.);return;}
  #ifdef MASKED
  uint bits=texelFetch(blocks,ivec2(uv*res)/8,0).r; // Tiles of the full frame.
  if(bits==0u){color=vec4(0.);return;}
  #endif
  vec2 axis=w.xz-drift*w.y;
  float span=length(axis);
  #ifdef QUIET
  const float overhead=0.,storm=0.,activeSky=0.;
  #elif defined(WEAK)
  const float overhead=0.,storm=0.;
  float activeSky=smoothstep(2.8,5.6,kp);
  #else
  float overhead=(1.-smoothstep(.18,.82,span))*smoothstep(5.2,8.5,kp);
  float storm=smoothstep(3.9,7.6,kp);
  #if defined(STORM) || defined(INTENSE) || defined(FULL)
  const float activeSky=1.;
  #else
  float activeSky=smoothstep(2.8,5.6,kp);
  #endif
  #endif
  // Around the magnetic zenith even very narrow field lines fan out. Resolve
  // these only in short-lived groups within the low layer, below the red haze.
  float fan=0.;
  if(overhead>0.){
    vec2 radial=axis/max(.012,span);
    float plume=fBm(radial*7.+axis*7.+pattern.xy*25.+vec2(t*.092,t*.053));
    float lod=max(0.,log2(148.*slope.y/(res.y*max(.01,span))));
    vec2 q=radial*63.+axis*7.+pattern.zw*91.+vec2(.31*t,plume*.51);
    float fibers=textureLod(field,q/256.,lod).x;
    float wisps=textureLod(field,(q*2.9+fibers*.29)/256.,lod+1.52).x;
    float brush=.68*(fibers-.5)+.32*(wisps-.5);
    fan=.78*(plume-.5)+brush*(.26+.72*smoothstep(.35,.72,plume));
    fan*=overhead*smoothstep(.012,.084,span);
  }
  // Texture coordinates in magnetic azimuth and distance. Samples within
  // a sheet remain coherent along the field, while distant sheets separate.
  // Whole repeats around the pole avoid a seam when turning through south.
  float heading=span>.01?atan(axis.x,axis.y)/tau:0.;
  float filaments=storm*smoothstep(.22,.8,span);
  float rayLod=max(0.,log2(512.*slope.y/(pi*res.y*max(span,.01))));
  #ifdef FULL
  const int stepCount=336;
  #else
  const int stepCount=168;
  #endif
  vec3 L=vec3(0.);
  float last=start,stepIndex=0.,stride=1.;
  // Beyond the map even the field line tilt cannot bring a sample back
  // inside. Keep the original spacing at the edge and take longer steps
  // only where height diffusion already filters a larger footprint.
  float limit=(extent+25.)/max(.01,max(abs(axis.x),abs(axis.y)));
  #ifdef QUIET
  // The lowest set bit gives the next non-empty block in ray order.
  for(int chunk=0;chunk<28;chunk++){
    if(bits==0u||last>limit)break;
    uint bit=bits&(~bits+1u);
    bits^=bit;
    stepIndex=6.*floor(log2(float(bit))+.5);
    float begin=stepIndex/float(stepCount);
    last=mix(start,end,begin*(.52+.48*begin));
    for(int i=0;i<6;i++){
  #else
  #ifdef MASKED
  // Up to step 36 the midpoint stays below 123 km, so the stride is
  // exactly one. Above that height keep the original sequence of additions.
  stepIndex=min(36.,6.*floor(log2(float(bits&(~bits+1u)))+.5));
  float begin=stepIndex/float(stepCount);
  last=mix(start,end,begin*(.52+.48*begin));
  #endif
  for(int i=0;i<stepCount;i++){
  #endif
    if(last>limit||stepIndex>=float(stepCount))break;
    stepIndex+=stride;
    float a=min(1.,stepIndex/float(stepCount));
    float d=mix(start,end,a*(.52+.48*a));
    vec3 pos=w*mix(last,d,.5);
    float h=pos.y+dot(pos.xz,pos.xz)/(2.*(radiusEarth+pos.y));
    vec2 xz=pos.xz-drift*(h-floorH);
    // The high, longer-lived emission spreads across field lines. Read
    // broader levels of the flux atlas there, leaving the base sharply folded.
    float diffusion=smoothstep(107.,180.,h);
    float baseStep=(end-start)*(.52+.96*a-.48*stride/float(stepCount))/float(stepCount);
    float lod=log2(max(1.,baseStep*span*1.07))+diffusion*(3.45-.73*overhead);
    #if !defined(FULL) && !defined(QUIET)
    // Above the sharp lower border the mip footprint already spans
    // several samples. Keep the first 140 km identical.
    stride=1.+3.4*activeSky*smoothstep(123.,191.,h)
             +float(kp>2.8)*2.6*smoothstep(140.,200.,h);
    #endif
    #if defined(MASKED) && !defined(QUIET)
    uint visible=bits>>min(27u,uint(stepIndex)/6u);
    if((visible&1u)==0u){
      if(visible==0u)break;
      last=d;continue;
    }
    #endif
    vec2 footprint=.5+xz/(2.*extent);
    vec4 f;
    float prompt=1.;
    if(activeSky==0.){
      f=textureLod(flux,footprint,lod);
    }else{
      vec4 memory=textureLod(afterglow,footprint,max(0.,lod-1.));
      vec4 oxygen=vec4(memory.xyz,.69*memory.x);
      if(h>=180.&&activeSky==1.){
        f=oxygen;
      }else{
        vec4 current=textureLod(flux,footprint,lod);
        // Compare the two sources at matched resolution. A newly lit field
        // line briefly shows a nitrogen edge before its green intensity peaks.
        f=mix(current,oxygen,activeSky*(.61+.39*diffusion));
        if(h<143.&&f.x>.00001){
          float incident=lod>=1.?current.x:textureLod(flux,footprint,1.).x;
          float rise=(incident-memory.x)/(incident+memory.x+.0001);
          prompt=mix(1.,smoothstep(-.25,.43,rise)*2.46,activeSky);
        }
      }
      float upper=gauss((h-222.)/56.);
      L+=(d-last)*memory.w*upper*activeSky*vec3(.91,.083,.15)
          *(.008+.068*storm+.046*overhead);
    }
    if(f.x>.00001){
      vec3 state=f.yzw/f.x;
      // Break up the edge over a few kilometres along each sheet. Different
      // heights see slightly displaced waves, with softer detail at the top.
      float fine=0.,strand=0.;
      if(h<180.){
        float driftWave=n(xz*.052+vec2(t*.23,h*.018-t*.081))-.5;
        float flicker=n(xz*.186+vec2(driftWave*.87+t*.37,t*.16-h*.029))-.5;
        fine=(.19+.8*state.x)*(1.-diffusion)*(driftWave+.69*flicker);
        if(filaments>0.){
          float range=length(xz);
          // Modulate detail with the existing moving field and local
          // precipitation. Azimuth alone would paint parallel columns.
          float group=.5+driftWave+.32*(state.y-.55);
          vec2 st=vec2(heading*2.,range/4608.)+vec2(-.78*t+group*.74+.65*(state.x-.5),pattern.x*63.)/256.;
          vec2 cell=st*256.-.5;
          st=(floor(cell)+smoothstep(0.,1.,fract(cell))+.5)/256.;
          float streak=textureLod(field,st,rayLod).r-.5;
          float threads=textureLod(field,2.*st+vec2(.011*t,.037),rayLod+1.).r-.5;
          strand=(streak+.46*threads)*filaments*(1.-diffusion)*smoothstep(.24,.81,group);
        }
      }
      float height=h+(4.2+3.54*storm)*fine+5.35*strand;
      vec3 emissionAt=emission(height,state.x,state.y,state.z,prompt);
      if(activeSky<1.)emissionAt+=redOxygen(height,state.x,state.y)*(1.-activeSky);
      if(overhead>0.){
        emissionAt*=mix(vec3(1.),vec3(.65,.91,1.45),overhead);
        emissionAt*=max(.14,1.+fan*(2.6-1.81*diffusion));
      }
      L+=(d-last)*f.x*emissionAt*max(.11,1.+1.48*fine+1.02*strand);
    }
    last=d;
  }
  #ifdef QUIET
  }
  #endif
  L*=mix(vec3(1.),vec3(1.24,.68,.49),storm*(1.-smoothstep(.1,.25,w.y)));
  color=vec4(L*exposure()*smoothstep(.046,.26,w.y),0.);
}`;

// Catmull-Rom enlargement of the volume layer. Nine bilinear taps cover the
// 4 x 4 texel footprint. Clamp the small negative lobes next to bright folds.
const enlargeFS=header+`
in vec2 uv;out vec4 color;
uniform sampler2D veil;
void main(){
  vec2 size=vec2(textureSize(veil,0));
  vec2 pos=uv*size,mid=floor(pos-.5)+.5,f=pos-mid;
  vec2 w0=f*(-.5+f*(1.-.5*f)),w1=1.+f*f*(-2.5+1.5*f);
  vec2 w2=f*(.5+f*(2.-1.5*f)),w3=f*f*(-.5+.5*f),w=w1+w2;
  vec2 a=(mid-1.)/size,b=(mid+w2/w)/size,c=(mid+2.)/size;
  vec3 L=w0.y*(w0.x*texture(veil,a).rgb+w.x*texture(veil,vec2(b.x,a.y)).rgb+w3.x*texture(veil,vec2(c.x,a.y)).rgb)
        +w.y*(w0.x*texture(veil,vec2(a.x,b.y)).rgb+w.x*texture(veil,b).rgb+w3.x*texture(veil,vec2(c.x,b.y)).rgb)
        +w3.y*(w0.x*texture(veil,vec2(a.x,c.y)).rgb+w.x*texture(veil,vec2(b.x,c.y)).rgb+w3.x*texture(veil,c).rgb);
  color=vec4(max(L,vec3(0.)),0.);
}`;

// Low-frequency skylight incident on snow and water, integrated in world azimuth.
const lightFS=header+atmospheric+`
in vec2 uv;out vec4 color;
uniform sampler2D flux,afterglow;
void main(){
  float a=(uv.x-.5)*tau;
  vec2 w=vec2(sin(a),cos(a));
  vec3 sum=vec3(0.);
  for(int i=0;i<100;i++){
    float d=3.5+7.*float(i);
    vec2 footprint=.5+w*d/(2.*extent);
    vec3 f=textureLod(flux,footprint,4.7).rgb;
    vec3 light=f.x*vec3(.16,1.,.52);
    if(kp>2.8){
      vec4 history=textureLod(afterglow,footprint,3.7);
      vec3 green=vec3(.13*history.x+.28*history.y,history.x,.36*history.x);
      vec3 red=vec3(.21,.03,.075)*history.w;
      light=mix(light,green+red,smoothstep(2.8,5.6,kp));
    }
    sum+=light/(1.+.0000075*d*d);
  }
  color=vec4(sum*exposure()*7.,1.);
}`;
class Curtains {
  static newPattern(){
    const words=crypto.getRandomValues(new Uint32Array(4));
    return Float32Array.from(words,x=>(x>>>8)/16777216);
  }
  constructor(r,windLab=false){
    this.r=r;
    this.arc=r.program(arcVS(windLab),arcFS,'Magnetic arcs');
    // No oxygen history is sampled at low Kp. Keep the same 168 steps
    // wherever even one of them can contribute to a visible curtain.
    this.quiet=r.program(quadVS,volumeFS('QUIET'),'Quiet arc');
    this.mask=r.program(quadVS,maskFS,'Visible ray segments');
    this.sum=r.program(quadVS,sumFS,'Occupied cell integral');
    this.occupancy=r.program(quadVS,occupancyFS,'Aurora bounds');
    this.storm=r.program(quadVS,volumeFS('STORM'),'Storm');
    this.intense=r.program(quadVS,volumeFS('INTENSE'),'Intense storm');
    this.sparse=r.program(quadVS,volumeFS('SPARSE'),'Sparse aurora');
    this.weak=r.program(quadVS,volumeFS('WEAK'),'Weak aurora');
    this.volume=r.program(quadVS,volumeFS('TRANSITION'),'Altitude layers');
    this.response=r.program(quadVS,responseFS,'Oxygen afterglow');
    this.enlarge=r.program(quadVS,enlargeFS,'Aurora reconstruction');
    this.light=r.program(quadVS,lightFS,'Coastal light');
    this.reflection=r.target(384,1);
    const g=r.g;
    g.texParameteri(g.TEXTURE_2D,g.TEXTURE_WRAP_S,g.REPEAT);
  }
  reset(){
    this.last=null;
    // Both layers reinitialize on the next storm. Retain them for quick
    // slider changes, then return the storage if the sky stays quiet.
    if(!this.history)return;
    const now=performance.now();
    this.quietSince??=now;
    if(now-this.quietSince>30000){
      for(const layer of this.history)this.r.release(layer);
      this.history=null;
    }
  }
  clearSky(){
    this.reset();
    if(!this.map)return;
    const now=performance.now();
    this.clearSince??=now;
    if(now-this.clearSince>30000)this.trim();
  }
  trim(){
    this.r.release(this.map);
    this.r.release(this.occupied);
    this.r.release(this.columns);
    this.r.release(this.blocks);
    this.r.release(this.veil);
    this.map=this.occupied=this.columns=this.blocks=this.veil=null;
    if(!this.last&&this.history){
      for(const layer of this.history)this.r.release(layer);
      this.history=null;
    }
  }
  integrate(p){
    const r=this.r,g=r.g,u=this.response;
    this.quietSince=null;
    if(!this.history){
      this.history=[0,1].map(()=>{
        const layer=r.target(1024,1024,11);
        g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);
        return layer;
      });
    }
    // Seconds of visible animation, independent of the Kp-driven drift rate.
    const last=this.last, dt=last?p.clock-last.clock:0;
    const fresh=!last||last.pattern!==p.pattern||last.focus!==p.focus||last.desktop!==p.desktop||dt<0||dt>.51||
      (dt===0&&(p.t!==last.t||p.kp!==last.kp));
    const edit=!fresh&&p.windInput&&p.windInput!==last.windInput?WindLab.lightChange(last.windInput,p.windInput):0;
    if(!fresh&&!edit&&dt===0)return this.history[0];
    const delta=fresh?0:Math.abs(p.kp-last.kp);
    // E-folding times in seconds, chosen as representative, not universal.
    // Blend out obsolete footprints while the slider reshapes the oval.
    const green=fresh?1:-Math.expm1(-dt/.67-delta*2);
    // New incident flux always uses the current controls. Retain the
    // long-lived red emission left by an ongoing or receding breakup.
    const s=p.substorm;
    const replaceRed=edit&&!(s?.burst||s?.expansion||s?.recovery)?edit:0;
    // In FP16 a 25 s decay can round to zero per frame. Accumulate time
    // and update the very slow layer in larger steps.
    const elapsed=fresh?0:p.clock-last.redClock;
    const change=fresh?0:Math.abs(p.kp-last.redKp);
    const updateRed=fresh||replaceRed>0||elapsed>=.25||change>=.05;
    const red=fresh?1:updateRed?-Math.expm1(-elapsed/25-change*2):0;
    const [src,dst]=this.history;
    r.bind(dst);r.use(u);
    r.sample(u.flux,4,this.map.tex);
    r.sample(u.previous,5,src.tex);
    g.uniform2f(u.response,green+edit*(1-green),red+replaceRed*(1-red));
    r.quad();
    r.texture(5,dst.tex);
    g.generateMipmap(g.TEXTURE_2D);
    this.history.reverse();
    this.last={clock:p.clock,t:p.t,kp:p.kp,pattern:p.pattern,focus:p.focus,desktop:p.desktop,windInput:p.windInput,
      redClock:updateRed?p.clock:last.redClock,redKp:updateRed?p.kp:last.redKp};
    return dst;
  }
  markVisible(response){
    const r=this.r,g=r.g;
    if(!this.occupied){
      this.occupied=r.target(128,128,1,g.R32F);
      this.columns=r.target(128,128,1,g.R16F);
    }
    r.bind(this.occupied);r.use(this.occupancy);
    r.sample(this.occupancy.flux,4,this.map.tex);
    r.sample(this.occupancy.afterglow,5,response.tex);r.quad();
    const sum=this.sum;r.use(sum);
    r.bind(this.columns);g.uniform1i(sum.column,0);
    r.sample(sum.cells,4,this.occupied.tex);r.quad();
    r.bind(this.occupied);g.uniform1i(sum.column,1);
    r.sample(sum.cells,4,this.columns.tex);r.quad();
    const w=Math.ceil(r.w/8),h=Math.ceil(r.h/8);
    if(this.blocks?.w!==w||this.blocks.h!==h){
      r.release(this.blocks);
      this.blocks=r.target(w,h,1,g.R32UI);
    }
    r.bind(this.blocks);r.use(this.mask);
    r.sample(this.mask.occupied,6,this.occupied.tex);r.quad();
  }
  // The volume is diffuse, unlike the stars and ridges around it. Integrate it
  // on a coarser grid of fixed angular size and enlarge the result. Retain
  // more samples around the sharper lower rim during active displays.
  reduction(active){
    const scale=this.r.h/(this.r.params.desktop?(active?660:416):(active?720:480));
    return scale<1.25?1:scale;
  }
  // Returns the layer to draw into, or null to add to the full frame directly.
  layer(scale){
    const r=this.r;
    if(scale===1){r.release(this.veil);return this.veil=null;}
    const w=Math.ceil(r.w/scale),h=Math.ceil(r.h/scale);
    if(this.veil?.w!==w||this.veil.h!==h){
      r.release(this.veil);
      this.veil=r.target(w,h);
    }
    return this.veil;
  }
  draw(){
    const r=this.r, g=r.g, u=this.arc, p=r.params;
    this.clearSince=null;
    if(!this.map) {
      this.map=r.target(2048,2048,12);
      g.texParameteri(g.TEXTURE_2D,g.TEXTURE_MIN_FILTER,g.LINEAR_MIPMAP_LINEAR);
    }
    r.bind(this.map); g.clearColor(0,0,0,0); g.clear(g.COLOR_BUFFER_BIT);
    r.use(u);
    g.uniform4fv(u.pattern,p.pattern);
    const bearing=p.focus;
    // At high saved elevations a corner of the view can cross the zenith.
    // Choose the coverage from the resting tilt so cursor motion cannot
    // reveal the rear cutoff or switch arc sets during a gesture.
    const forwardOnly=p.desktop&&(p.restAlt??p.alt)<=50;
    r.integer(u.forwardOnly,forwardOnly?1:0);
    g.uniform3f(u.home,bearing,sind(bearing),cosd(bearing));
    if(u.windShape){
      g.uniform3f(u.windShape,p.windGain??1,p.windWidth??1,p.windOffset??0);
      g.uniform4f(u.windFlow,p.windSupply??0,p.windThermal??0,p.windCompression??0,p.windShear??0);
    }
    g.uniform1f(u.seconds,p.clock);
    const s=p.substorm??Substorm.sample(p.pattern,p.clock);
    g.uniform4f(u.stages,s.charge,s.burst,s.expansion,s.recovery);
    // L1 measurements modulate a local event. Never change its Kp,
    // travel distance, phase clock or its energy envelope at low activity.
    const strength=Math.min(1.31,s.amplitude*(p.drive??1));
    g.uniform4f(u.onset,s.origin,s.direction,s.reach,strength);
    g.uniform4f(u.evolution,s.advance,s.echo,s.dip,s.winding);
    r.integer(u.layers,1);r.integer(u.flatMap,1);
    g.bindVertexArray(r.vao);g.enable(g.BLEND);g.blendFunc(g.ONE,g.ONE);
    // Skip trailing strips only while their continuous gain is exactly zero.
    // Band 4 lights up before band 3, so enable their instances together.
    const bands=4+Number(p.kp>1.89)+2*Number(p.kp>3.69)
      +Number(!forwardOnly&&p.kp>3.87)+4*Number(p.kp>5.6);
    g.drawArraysInstanced(g.TRIANGLE_STRIP,0,8194,bands);
    g.disable(g.BLEND);
    r.texture(4,this.map.tex);g.generateMipmap(g.TEXTURE_2D);
    // The comparison renderer also uses the same light on land and water.
    // Match the float uniform at the boundary during a continuous Kp change.
    const keep=p.full||Math.fround(p.kp)>Math.fround(2.8);
    if(!keep)this.reset();
    const response=keep?this.integrate(p):this.map;
    // In dense storms the prepass costs more than the empty samples it saves.
    const skip=!p.full&&!p.sheets&&p.kp<=4.5&&r.w*r.h>=512*1024;
    if(skip)this.markVisible(response);
    r.bind(this.reflection);r.use(this.light);
    r.sample(this.light.flux,4,this.map.tex);
    r.sample(this.light.afterglow,5,response.tex);r.quad();
    const veil=this.layer(p.full||p.sheets?1:this.reduction(keep));
    r.bind(veil??r.sky);
    if(!veil)g.enable(g.BLEND);
    if(!p.sheets){
      // Full simulation uses native pixels and twice the samples, including
      // the red upper layer. Only compile it if the viewer actually needs it.
      if(p.full)this.full??=r.program(quadVS,volumeFS('FULL'),'Full volume');
      const volume=p.full?this.full:skip ? (!keep?this.quiet:p.kp<=3.9?this.weak:this.sparse)
                        : (p.kp>=7.6?this.intense:p.kp>5.6?this.storm:this.volume);
      r.use(volume);
      if(volume.blocks)r.sample(volume.blocks,6,this.blocks.tex);
      if(volume.pattern)g.uniform4fv(volume.pattern,p.pattern);
      r.sample(volume.flux,4,this.map.tex);
      if(volume.afterglow)r.sample(volume.afterglow,5,response.tex);
      r.quad();
      if(veil){
        r.bind(r.sky);g.enable(g.BLEND);
        r.use(this.enlarge);r.sample(this.enlarge.veil,4,veil.tex);r.quad();
      }
    }else{
      r.use(u);r.integer(u.layers,13);r.integer(u.flatMap,0);
      g.drawArraysInstanced(g.TRIANGLE_STRIP,0,8194,bands*13);
    }
    g.disable(g.BLEND);
  }
}
