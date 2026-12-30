import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Button } from './button';
import { MainNavigation, MobileNavigation } from './navigation';
import { Sheet, SheetContent, SheetTrigger } from './sheet';
import { Menu, FileText } from 'lucide-react';

export function Header() {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border/80 bg-background/90 backdrop-blur-md">
      <div className="container flex h-16 items-center justify-between">
        <Link to="/" className="group flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-primary text-primary-foreground shadow-[0_6px_16px_-8px_hsl(var(--primary))] transition-transform group-hover:-rotate-3">
            <FileText className="h-5 w-5" />
          </div>
          <div className="leading-none">
            <span className="font-display block text-[1.35rem] font-medium tracking-tight text-foreground">
              ChatDoc<span className="text-accent">.</span>
            </span>
            <span className="eyebrow mt-0.5 block text-[9px]">Policy Desk</span>
          </div>
        </Link>

        <div className="hidden md:block">
          <MainNavigation />
        </div>

        <div className="md:hidden">
          <Sheet open={mobileMenuOpen} onOpenChange={setMobileMenuOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="sm">
                <Menu className="h-5 w-5" />
              </Button>
            </SheetTrigger>
            <SheetContent side="right">
              <MobileNavigation />
            </SheetContent>
          </Sheet>
        </div>
      </div>
    </header>
  );
}
