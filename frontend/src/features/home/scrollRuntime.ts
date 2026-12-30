import { gsap } from 'gsap';
import { ScrollTrigger } from 'gsap/ScrollTrigger';
import Lenis from 'lenis';
gsap.registerPlugin(ScrollTrigger);
gsap.ticker.lagSmoothing(0);
export { gsap, ScrollTrigger, Lenis };