import { Link } from 'wouter';
import { Brand, Settings } from '../ui/bits.tsx';
export const PageBar = () => <header className="bar page-bar"><Link href="/" className="logo word"><Brand /></Link><nav><Link href="/">Cities</Link><Link href="/coverage">Coverage</Link><Link href="/coverage/updates">Updates</Link><Link href="/about">About</Link></nav><Settings /></header>;
