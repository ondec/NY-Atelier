import { Smartphone } from 'lucide-react';
import { ArrowRight, Heart } from './NyIcons.jsx';
import './AppPromoCard.css';

/** Shared design on both public sites; no download links until the app is released. */
export default function AppPromoCard({ imageSrc, markSrc, contactHref }) {
  return <section className="app-promo container" aria-labelledby="app-promo-title">
    <div className="app-promo-copy">
      <p className="app-promo-eyebrow">THE NY ATELIER APP</p>
      <h2 id="app-promo-title">NY, in your <em>pocket.</em></h2>
      <p className="app-promo-description">Discover the collections. Save your favourites. Carry a little NY wherever you go.</p>
      <span className="app-promo-status"><Smartphone size={16} aria-hidden="true"/>Coming soon on iOS & Android</span>
      <a className="app-promo-link" href={contactHref}>Ask about the app<ArrowRight size={16} aria-hidden="true"/></a>
    </div>
    <div className="app-promo-visual" aria-hidden="true">
      <span className="app-promo-orbit app-promo-orbit--outer"/>
      <span className="app-promo-orbit app-promo-orbit--inner"/>
      <div className="app-promo-phone">
        <div className="app-promo-island"/>
        <div className="app-promo-phone-brand"><img src={markSrc} alt="" loading="lazy"/><span>NY ATELIER</span></div>
        <div className="app-promo-phone-photo"><img src={imageSrc} alt="" loading="lazy"/><span className="app-promo-phone-save"><Heart size={15}/></span></div>
        <div className="app-promo-phone-caption"><span>CONSIDERED. DISTINCTLY NY.</span><strong>Made for your story.</strong></div>
        <span className="app-promo-home-bar"/>
      </div>
      <span className="app-promo-seal">A LITTLE NY.<br/>EVERY DAY.</span>
    </div>
  </section>;
}
