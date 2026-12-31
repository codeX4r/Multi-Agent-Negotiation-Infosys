'use client';

import { Component, useEffect, useMemo, useRef, type ReactNode } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import type { Mood, SeatCamera } from './OfferPreview';

type Props = {
  vendor: Mood;
  finance: Mood;
  visible: boolean;
  seat: SeatCamera;
  onReady: (ready: boolean) => void;
  onFailure: (failed: boolean) => void;
};

class SceneBoundary extends Component<{ children: ReactNode; fail: Props['onFailure'] }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.fail(true); }
  render() { return this.state.failed ? null : this.props.children; }
}


import { ContactShadows, Environment, Lightformer, RoundedBox } from '@react-three/drei';
import { ACESFilmicToneMapping, SRGBColorSpace, Vector3, MathUtils, type Group, type SpotLight } from 'three';
import { makeStudio, type Studio } from './tableMaterials';

type Vector = [number, number, number];

function Negotiator({ mood, side = false, studio: s }: { mood: Mood; side?: boolean; studio: Studio }) {
  const skin = side ? s.bronze : s.skin;
  const suit = side ? s.rust : s.navy;
  const angry = mood === 'annoyed', thinking = mood === 'thinking', happy = mood === 'pleased';
  const ball = (material: Studio['skin'], position: Vector, scale: Vector, roll = 0, pitch = 0) =>
    <mesh castShadow geometry={s.sphere} material={material} position={position} scale={scale} rotation={[pitch, 0, roll]} />;
  return (
    <group position={side ? [1.62, 0, -1.97] : [-.58, 0, -2.35]} rotation-y={side ? -.4 : .12}>
      <RoundedBox position={[0, .35, -.44]} args={[1.83, 1.95, .31]} radius={.15} smoothness={3} material={s.trim} />
      <RoundedBox position={[0, .35, -.39]} args={[1.76, 1.89, .34]} radius={.16} smoothness={3} material={s.chair} />
      {ball(suit, [0,.26,0], [.75,.74,.44])}
      {ball(s.paper, [0,.59,.3], [.3,.39,.14])}
      {ball(skin, [0,.96,0], [.25,.32,.24])}
      {ball(side ? s.chair : s.brass, [0,.55,.442], [.075,.2,.035])}
      {ball(side ? s.chair : s.brass, [0,.75,.423], [.09,.075,.05])}
      <group position={[0,1.44,.055]} rotation={[angry ? .09 : -.055,0,thinking ? .12 : happy ? -.055 : 0]}>
        {ball(s.hair, [0,.07,-.14], [.658,.687,.56])}
        {side && ball(s.hair, [.32,.64,-.24], [.31,.32,.31])}
        {ball(skin, [0,0,0], [.625,.66,.588])}
        <mesh material={s.hair} position={[0,.06,0]} rotation={[.07,0,.17]} castShadow>
          <sphereGeometry args={[.667, 44, 18, 0, Math.PI*2, 0, 1.15]} />
        </mesh>
        {ball(s.hair, [-.215,.48,.305], [.424,.153,.29], .31)}
        {ball(s.hair, [.39,.408,.25], [.27,.144,.26], -.64)}
        {[-1,1].map(sign => (
          <group key={sign}>
            {ball(skin, [sign*.607,-.05,0], [.096,.14,.099])}
            {ball(s.ink, [sign*.222,0,.55], [.05,.083,.036])}
            {ball(s.paper, [sign*.222-.012,.032,.584], [.014,.015,.009])}
            {ball(s.hair, [sign*.22,thinking && sign===1 ? .234 : .176,.535], [.123,.029,.032], sign*(angry ? .38 : -.14))}
            {side && <mesh material={s.brass} position={[sign*.225,0,.61]}>
              <torusGeometry args={[.184,.017,8,32]} />
            </mesh>}
          </group>
        ))}
        {ball(skin, [0,-.09,.575], [.073,.08,.067])}
        {side && ball(s.brass, [0,.02,.61], [.055,.017,.016])}
        {happy || angry ? (
          <mesh key="curved-mouth" material={s.ink} position={[0,angry ? -.35 : -.124,.572]} rotation-z={angry ? .7 : 3.84}>
            <torusGeometry args={[.14,.019,8,24,1.74]} />
          </mesh>
        ) : ball(s.ink, [thinking ? .05 : 0,-.255,.541], [.098,.02,.022], thinking ? -.22 : 0)}
      </group>
      {[-1,1].map(sign => (
        <group key={sign}>
          {ball(suit, [sign*.596,.434,.182], [.231,.433,.246], sign*.44, -.48)}
          {ball(suit, [sign*.665,.198,.574], [.194,.198,.431], 0, .082)}
          {ball(s.paper, [sign*.663,.153,.922], [.17,.154,.115])}
          {ball(skin, [sign*.61,.12,1.089], [.177,.123,.219])}
          {ball(skin, [sign*.49,.136,1.083], [.085,.087,.14])}
        </group>
      ))}
    </group>
  );
}

// Same time units as the pinned offer story. Hold each shot while the text settles.
const shots = [
  // time, camera x/y/z, target x/y/z, card x/y (%)
  [0, 0,3.85,7.32, 0,.74,0, 46,74],
  [.16, 0,3.85,7.32, 0,.74,0, 46,74],
  [.78, -1.65,2.14,4.64, -.53,.92,-2, 22,78],
  [1.04, -1.65,2.14,4.64, -.53,.92,-2, 22,78],
  [1.54, 0,4.96,5.99, 0,.89,0, 50,74],
  [1.59, 0,4.96,5.99, 0,.89,0, 50,74],
  [1.9, 2.05,2.12,4.42, 1.47,.96,-1.97, 78,81],
  [2.25, 2.05,2.12,4.42, 1.47,.96,-1.97, 78,81],
  [2.77, -1.95,2.01,4.03, -.5,.92,-2, 22,79],
  [3.09, -1.95,2.01,4.03, -.5,.92,-2, 22,79],
  [3.92, 0,5.35,7.12, 0,.69,0, 46,74],
];

function Camera({ seat, visible, studio }: Pick<Props, 'seat' | 'visible'> & { studio: Studio }) {
  const invalidate = useThree(state => state.invalidate);
  const stage = useThree(state => state.gl.domElement.closest<HTMLElement>('.buyer-scene'));
  const point = useMemo(() => new Vector3(), []);
  const pool = useRef<SpotLight>(null);
  const hands = useRef<Group>(null);
  useEffect(() => {
    if (!visible) return;
    seat.invalidate = invalidate;
    invalidate();
    const observer = new MutationObserver(() => invalidate());
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    return () => { delete seat.invalidate; observer.disconnect(); };
  }, [seat, visible, invalidate]);
  useEffect(() => {
    stage?.style.setProperty('--paper', 'url(' + studio.paperUrl + ')');
    return () => { stage?.style.removeProperty('--paper'); };
  }, [stage, studio]);
  useFrame(({ camera }) => {
    const time = seat.progress;
    const index = shots.findIndex(shot => shot[0] > time);
    const end = index < 1 ? shots.length - 1 : index;
    const from = shots[end-1], to = shots[end];
    const t = MathUtils.smoothstep(time, from[0], to[0]);
    const value = (i: number) => MathUtils.lerp(from[i], to[i], t);
    camera.position.set(value(1), value(2), value(3));
    camera.lookAt(value(4), value(5), value(6));
    camera.updateMatrixWorld();
    const light = document.documentElement.dataset.theme === 'light';
    if (pool.current) {
      pool.current.intensity = light ? 32 : 52;
      pool.current.angle = light ? .83 : .63;
    }
    if (hands.current) {
      const reach = MathUtils.smoothstep(time,1.25,1.52) - MathUtils.smoothstep(time,1.59,1.77);
      hands.current.visible = reach > 0;
      hands.current.position.z = 3.7 - reach * 2.38;
    }
    if (!stage) return;
    const close = MathUtils.smoothstep(time,.16,.72) - MathUtils.smoothstep(time,3.1,3.92);
    stage.style.setProperty('--edge-fade', (close * 12) + '%');
    const label = (name: string, x: number, y: number, z: number) => {
      point.set(x,y,z).project(camera);
      stage.style.setProperty('--'+name+'-x', (50 + 50*point.x)+'%');
      stage.style.setProperty('--'+name+'-y', (50 - 50*point.y)+'%');
    };
    label('vendor',-.58,2.24,-2.33);
    label('finance',1.64,2.42,-2);
    stage.style.setProperty('--card-x', value(7)+'%');
    stage.style.setProperty('--card-y', value(8)+'%');
  });
  return <>
    <spotLight ref={pool} position={[0,4,.6]} penumbra={1} color="#ffeac6" />
    <group ref={hands} visible={false}>
      {[-1,1].map(sign => <group key={sign} position={[sign*1.31,0,0]} rotation-y={sign*.28}>
        <mesh geometry={studio.sphere} material={studio.buyer} scale={[.245,.216,.82]} position={[0,.2,.93]} />
        <mesh geometry={studio.sphere} material={studio.paper} scale={[.189,.157,.13]} position={[0,.157,.27]} />
        <mesh geometry={studio.sphere} material={studio.skin} scale={[.21,.143,.29]} position={[0,.143,.014]} />
        <mesh geometry={studio.sphere} material={studio.skin} scale={[.094,.095,.19]} position={[-sign*.155,.154,-.024]} />
      </group>)}
    </group>
  </>;
}

function StudioTable(props: Props) {
  const s = useMemo(makeStudio, []);
  useEffect(() => () => s.dispose(), [s]);
  return <>
    <Camera seat={props.seat} visible={props.visible} studio={s} />
    <Environment frames={1} resolution={64}>
      <Lightformer position={[-3,4,3]} target={[0,0,0]} scale={[5,4,1]} intensity={2} color="#ffe0ba" />
      <Lightformer position={[4,2,1]} target={[0,0,0]} scale={[3,4,1]} intensity={1.2} color="#d2e6ff" />
    </Environment>
    <hemisphereLight intensity={.76} color="#fff8ef" groundColor="#735749" />
    <directionalLight castShadow position={[-4,7,4]} intensity={2.06} color="#ffebd5"
      shadow-mapSize={[1024,1024]} shadow-normalBias={.014} shadow-bias={-.00025}
      shadow-camera-near={2} shadow-camera-far={16} shadow-radius={3} />
    <directionalLight position={[4,2,3]} intensity={.87} color="#d2e5ff" />
    <directionalLight position={[1,4,-5]} intensity={1.45} color="#ffdfba" />
    <Negotiator mood={props.vendor} studio={s} />
    <Negotiator mood={props.finance} side studio={s} />
    <group scale={[3.38,1,2.38]}>
      <mesh position-y={-.185} material={s.wood} receiveShadow>
        <cylinderGeometry args={[1,.96,.35,96]} />
      </mesh>
      <mesh position-y={-.096} material={s.brass}>
        <cylinderGeometry args={[.994,.991,.031,96]} />
      </mesh>
      <mesh rotation-x={-Math.PI/2} material={s.felt} receiveShadow>
        <circleGeometry args={[.948,96]} />
      </mesh>
      <mesh rotation-x={-Math.PI/2} material={s.brass} position-y={.003}>
        <ringGeometry args={[.944,.958,96]} />
      </mesh>
      <mesh rotation-x={-Math.PI/2} material={s.brass} position-y={.004}>
        <ringGeometry args={[.875,.88,96]} />
      </mesh>
    </group>
    <group position={[-2.36,0,.69]} rotation-y={-.33}>
      <mesh position-y={.028} material={s.chair} castShadow><boxGeometry args={[.68,.056,.95]} /></mesh>
      <mesh position-y={.073} material={s.paper} castShadow receiveShadow><boxGeometry args={[.625,.034,.89]} /></mesh>
      {[0,1,2,3].map(i => <mesh material={s.trim} key={i} position={[-.07,.092,-.31+i*.127]}>
        <boxGeometry args={[i ? .44 : .29,.004,.014]} />
      </mesh>)}
      <mesh material={s.ink} position={[.249,.123,.02]} rotation-x={Math.PI/2} castShadow>
        <cylinderGeometry args={[.03,.03,.79,12]} />
      </mesh>
      <mesh material={s.brass} position={[.249,.123,-.26]} rotation-x={Math.PI/2}>
        <cylinderGeometry args={[.032,.032,.04,12]} />
      </mesh>
    </group>
    <ContactShadows frames={1} position={[0,.009,0]} scale={[6,4.1]} resolution={512}
      opacity={.67} blur={1.6} far={.46} color="#09191c" />
  </>;
}

export default function TableScene(props: Props) {
  return (
    <SceneBoundary fail={props.onFailure}>
      <Canvas dpr={[1,1.5]} frameloop={props.visible ? 'demand' : 'never'} shadows="percentage"
        camera={{ position: [0,3.85,7.32], fov: 35, near: .1, far: 35 }}
        onCreated={({ gl }) => {
          gl.toneMapping = ACESFilmicToneMapping;
          gl.outputColorSpace = SRGBColorSpace;
          gl.domElement.addEventListener('webglcontextlost', () => props.onFailure(true), { once: true });
          props.onReady(true);
        }}>
        <StudioTable {...props} />
      </Canvas>
    </SceneBoundary>
  );
}
