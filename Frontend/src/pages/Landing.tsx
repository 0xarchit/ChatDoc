import { Link } from 'react-router-dom';
import { ArrowRight, BookOpen, FileText, ScanLine, Search, UploadCloud } from 'lucide-react';
import { Button } from '@/components/ui/button';

export default function Landing() {
  return (
    <main className="desk-landing">
      <section className="landing-hero">
        <div className="landing-intro">
          <h1 className="desk-display">Find the answer.<br /><em>Keep the source.</em></h1>
          <p>Ask questions across policies, reports, and scanned documents. See the passages behind each answer.</p>
          <Button asChild className="landing-cta">
            <Link to="/dashboard">Open workspace <ArrowRight size={19} aria-hidden="true" /></Link>
          </Button>
        </div>
        <figure className="landing-preview" aria-label="Example answer with a page citation">
          <div className="landing-preview-top">
            <span><BookOpen size={17} aria-hidden="true" /> Document chat</span>
            <figcaption>Example</figcaption>
          </div>
          <div className="landing-preview-inner">
            <div className="landing-preview-file"><FileText size={17} aria-hidden="true" /> Travel policy.pdf</div>
            <div className="landing-preview-question">When should I submit my expense claim?</div>
            <div className="landing-preview-answer">
              <span className="desk-answer-icon"><BookOpen size={17} aria-hidden="true" /></span>
              <div>
                <strong>ChatDoc</strong>
                <p>Submit your claim within <b>30 days</b> of returning from your trip. Include an itemized receipt for each expense. <span className="desk-inline-source">1</span></p>
              </div>
            </div>
            <div className="landing-preview-source">
              <span className="desk-inline-source">1</span>
              <div><strong>Travel policy.pdf</strong><p>Expense reimbursement · Page 4</p></div>
            </div>
          </div>
        </figure>
      </section>
      <section className="landing-workflow" aria-labelledby="workflow-heading">
        <h2 id="workflow-heading" className="desk-display">From files to cited answers</h2>
        <div className="landing-workflow-grid">
          <div><UploadCloud aria-hidden="true" /><h3>Group related files</h3><p>Put contracts, policies, or reports in one folder and ask across them in the same conversation.</p></div>
          <div><ScanLine aria-hidden="true" /><h3>Read scanned pages</h3><p>English OCR makes PNG, JPEG, and scanned PDFs searchable, up to 20 scanned pages per file.</p></div>
          <div><Search aria-hidden="true" /><h3>Check the evidence</h3><p>Open a citation to see its source passage, page number, and retrieval details.</p></div>
        </div>
      </section>
    </main>
  );
}
