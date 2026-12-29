'use client';

import { Component, useEffect, type ReactNode } from 'react';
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

type Vector = [number, number, number];
function Oval({ at, size, color, tilt = 0 }: { at: Vector; size: Vector; color: string; tilt?: number }) {
  return (
    <mesh position={at} scale={size} rotation-z={tilt}>
      <sphereGeometry args={[1, 28, 20]} />
      <meshStandardMaterial color={color} roughness={.66} />
    </mesh>
  );
}

const ink = '#241d29';
const brass = '#e4b46e';

function Negotiator({ mood, side = false }: { mood: Mood; side?: boolean }) {
  const skin = side ? '#b86c45' : '#f2ac72';
  const coat = side ? '#b65438' : '#275885';
  const angry = mood === 'annoyed';
  const thinking = mood === 'thinking';
  const happy = mood === 'pleased';
  return (
    <group position={side ? [2.25, 0, -.95] : [0, 0, -2.25]} rotation-y={side ? -.59 : 0}>
      <Oval at={[0, .2, -.32]} size={[.84, 1.05, .3]} color="#122936" />
      <Oval at={[0, .25, 0]} size={[.75, .78, .43]} color={coat} />
      <Oval at={[0, .52, .29]} size={[.33, .47, .16]} color="#fff1d9" />
      <Oval at={[0, .46, .45]} size={[.08, .25, .045]} color={side ? ink : brass} />
      <group position={[0, 1.34, .06]} rotation={[angry ? .12 : -.06, 0, thinking ? .17 : happy ? -.08 : 0]}>
        <Oval at={[0, .12, -.16]} size={[.67, .74, .58]} color={ink} />
        {side && <Oval at={[.34, .66, -.2]} size={[.34, .34, .34]} color={ink} />}
        <Oval at={[0, 0, 0]} size={[.62, .66, .58]} color={skin} />
        <Oval at={[-.17, .53, .26]} size={[.54, .23, .32]} color={ink} tilt={.3} />
        <Oval at={[.35, .48, .23]} size={[.32, .2, .32]} color={ink} tilt={-.56} />
        {[-1, 1].map(sign => (
          <group key={sign}>
            <Oval at={[sign * .59, -.06, 0]} size={[.12, .16, .12]} color={skin} />
            <Oval at={[sign * .225, .018, .54]} size={[.051, happy ? .041 : .085, .034]} color={ink} />
            <Oval at={[sign * .22, thinking && sign === 1 ? .26 : .18, .526]}
              size={[.13, .032, .03]} color={ink} tilt={sign * (angry ? .42 : -.12)} />
            {side && <mesh position={[sign * .22, 0, .61]}>
              <torusGeometry args={[.185, .018, 8, 32]} /><meshStandardMaterial color={brass} />
            </mesh>}
          </group>
        ))}
        <Oval at={[0, -.09, .575]} size={[.076, .084, .07]} color={skin} />
        {side && <Oval at={[0, .02, .61]} size={[.05, .017, .016]} color={brass} />}
        {happy || angry ? (
          <mesh position={[0, angry ? -.335 : -.19, .536]} rotation-z={angry ? .53 : 3.67}>
            <torusGeometry args={[.16, .024, 8, 24, 2.08]} /><meshStandardMaterial color={ink} />
          </mesh>
        ) : <Oval at={[thinking ? .076 : 0, -.26, .538]} size={[.105, .025, .024]} color={ink} tilt={thinking ? -.22 : 0} />}
      </group>
      {[-1, 1].map(sign => (
        <group key={sign} position={[sign * .63, .2, .34]}>
          <Oval at={[0, 0, 0]} size={[.2, .21, .49]} color={coat} />
          <Oval at={[-sign * .06, 0, .46]} size={[.18, .125, .19]} color={skin} />
        </group>
      ))}
    </group>
  );
}

function Camera({ seat, visible }: Pick<Props, 'seat' | 'visible'>) {
  const invalidate = useThree(state => state.invalidate);
  useEffect(() => {
    if (!visible) return;
    seat.invalidate = invalidate;
    invalidate();
    return () => { delete seat.invalidate; };
  }, [seat, visible, invalidate]);
  useFrame(({ camera, size }) => {
    const wide = (1 - seat.progress) * (size.width < 500 ? .4 : 1);
    camera.position.set(0, 3.15 + wide * .65, 7.2 + wide * 1.15);
    camera.lookAt(0, .65, 0);
  });
  return null;
}

export default function TableScene({ vendor, finance, visible, seat, onReady, onFailure }: Props) {
  return (
    <SceneBoundary fail={onFailure}>
      <Canvas dpr={[1, 1.5]} frameloop={visible ? 'demand' : 'never'}
        camera={{ position: [0, 3.15, 7.2], fov: 36 }}
        onCreated={({ camera, gl }) => {
          camera.lookAt(0, .65, 0);
          gl.domElement.addEventListener('webglcontextlost', () => onFailure(true), { once: true });
          onReady(true);
        }}>
        <Camera seat={seat} visible={visible} />
        <hemisphereLight intensity={1.6} color="#fff7ed" groundColor="#536a83" />
        <directionalLight position={[-3, 3, 4]} intensity={1.9} color="#ffefd7" />
        <directionalLight position={[1, 3, -4]} intensity={3} color="#95eeff" />
        <spotLight position={[0, 5, 1]} angle={.62} penumbra={1} intensity={138} color="#fff3cb" />
        <Negotiator mood={vendor} />
        <Negotiator mood={finance} side />
        <group scale={[3.45, 1, 2.44]}>
          <mesh position-y={-.21}>
            <cylinderGeometry args={[1, .97, .32, 96]} />
            <meshStandardMaterial color="#152a33" />
          </mesh>
          <mesh position-y={-.05}>
            <cylinderGeometry args={[.99, 1, .085, 96]} />
            <meshStandardMaterial color={brass} metalness={.45} />
          </mesh>
          <mesh rotation-x={-Math.PI / 2}>
            <circleGeometry args={[.963, 96]} />
            <meshStandardMaterial color="#0c5051" roughness={.85} />
          </mesh>
          <mesh rotation-x={-Math.PI / 2} position-y={.005}>
            <ringGeometry args={[.89, .895, 96]} />
            <meshBasicMaterial color="#9ac4ab" />
          </mesh>
        </group>
        <group position={[-1.68, .035, .19]} rotation-y={-.32}>
          <mesh><boxGeometry args={[.87, .06, 1.1]} /><meshStandardMaterial color="#102f42" /></mesh>
          <mesh position-y={.048}><boxGeometry args={[.78, .025, .99]} /><meshStandardMaterial color="#e5dcbe" /></mesh>
          {[0, 1, 2, 3].map(i => <mesh key={i} position={[-.05, .065, -.31 + i * .125]}>
            <boxGeometry args={[i ? .53 : .32, .006, .023]} /><meshBasicMaterial color="#82989b" />
          </mesh>)}
          <mesh position={[.28, .088, .03]}><boxGeometry args={[.046, .05, .76]} /><meshStandardMaterial color={ink} /></mesh>
        </group>
      </Canvas>
    </SceneBoundary>
  );
}
