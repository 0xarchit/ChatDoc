import { useState } from 'react';
import { Link, NavLink } from 'react-router-dom';
import { ArrowUpRight, BookOpen, Menu } from 'lucide-react';
import { Button } from './button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from './sheet';

const links = [
  { href: '/about', title: 'About' },
  { href: '/privacy', title: 'Privacy' },
  { href: '/contact', title: 'Contact' },
];

export function Header() {
  const [open, setOpen] = useState(false);
  return (
    <header className="desk-site-header">
      <div className="desk-site-header-inner">
        <Link to="/" className="desk-brand">
          <span><BookOpen size={20} strokeWidth={1.75} aria-hidden="true" /></span>
          ChatDoc
        </Link>
        <nav className="hidden items-center gap-7 sm:flex" aria-label="Site navigation">
          {links.map(link => <NavLink key={link.href} to={link.href} className="text-sm hover:text-primary">{link.title}</NavLink>)}
          <Button asChild size="sm" variant="outline"><Link to="/dashboard">Workspace <ArrowUpRight size={15} className="ml-2" /></Link></Button>
        </nav>
        <div className="sm:hidden">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild><Button size="icon" variant="outline" aria-label="Open navigation"><Menu size={20} /></Button></SheetTrigger>
            <SheetContent>
              <SheetHeader><SheetTitle>Navigation</SheetTitle><SheetDescription className="sr-only">Go to another ChatDoc page.</SheetDescription></SheetHeader>
              <nav className="mt-6 grid gap-4" aria-label="Site navigation">
                {[{ href: '/dashboard', title: 'Workspace' }, ...links].map(link =>
                  <NavLink key={link.href} to={link.href} onClick={() => setOpen(false)}>{link.title}</NavLink>)}
              </nav>
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
