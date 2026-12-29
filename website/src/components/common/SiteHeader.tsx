import { Download, Menu, X } from 'lucide-react';
import { Logo } from './Logo';
import { SITE_PATHS } from '../../lib/site';

function Links({ englishPath }: { englishPath: string }) {
  return (
    <nav aria-label="メイン">
      <a href="/#features">悩み別の使い方</a>
      <a href="/#plans">料金プラン</a>
      <a href="/#faq">よくある質問</a>
      <a href={SITE_PATHS.articles}>読みもの</a>
      <a href={englishPath} lang="en">English</a>
    </nav>
  );
}

export function SiteHeader({ englishPath = SITE_PATHS.homeEn }: { englishPath?: string }) {
  return (
    <header className="site-bar">
      <Logo />
      <Links englishPath={englishPath} />
      <a className="download-link" href="/#download"><Download size={16} />無料ダウンロード</a>
      {/* 記事・法務ページはJavaScriptを配信しないため、開閉はブラウザに任せる */}
      <details className="menu-toggle" onKeyDown={event => {
        if (event.key === 'Escape') {
          event.currentTarget.open = false;
          event.currentTarget.querySelector('summary')?.focus();
        }
      }} onBlur={event => {
        if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false;
      }} onClick={event => {
        if (event.target instanceof Element && event.target.closest('a')) event.currentTarget.open = false;
      }}>
        <summary aria-label="メニュー"><Menu /><X /></summary>
        <Links englishPath={englishPath} />
      </details>
    </header>
  );
}
