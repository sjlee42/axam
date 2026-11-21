"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

type MenuLinkProps = {
  href: string;
  exact?: boolean;
  /** 주소와 상관없이 지금 보고 있는 메뉴로 칠할지 (교수 시험 화면은 주소가 /prof라서 따로 알려 준다). */
  current?: boolean;
  className: string;
  children: React.ReactNode;
};

/** 과목 메뉴의 링크. 지금 보고 있는 화면이면 배경을 칠하고 aria-current를 붙인다. */
export function MenuLink({ href, exact, current, className, children }: MenuLinkProps) {
  const pathname = usePathname();
  const onPath = exact ? pathname === href : pathname === href || pathname.startsWith(`${href}/`);
  const active = current ?? onPath;
  return (
    <Link href={href} aria-current={active ? "page" : undefined} className={`${className} ${active ? "bg-white" : "hover:bg-white/70"}`}>
      {children}
    </Link>
  );
}
