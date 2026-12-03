export function IntroStep() {
  return (
    <div className="tutorial-prose">
      <p>
        Canada Pension Plan (CPP) is earned from the contributions you make while you work. Old Age Security (OAS) is
        based on how long you have lived in Canada after age 18. This guide estimates both and, at the end, can fill
        your plan’s CPP and OAS income streams.
      </p>
      <p>You will need:</p>
      <ul>
        <li>
          Your <strong>Statement of Contributions</strong>, if you can get it: sign in to{" "}
          <a
            href="https://www.canada.ca/en/employment-social-development/services/my-account/cpp.html"
            target="_blank"
            rel="noreferrer"
          >
            My Service Canada Account
          </a>{" "}
          and open <em>Statement of Contributions</em>. If not, a quick estimate works.
        </li>
        <li>The age you plan to stop working, and roughly what you earn now.</li>
        <li>Roughly how many years you have lived in Canada since age 18.</li>
      </ul>
      <p className="tutorial-note">
        Single-person plans only. Quebec Pension Plan (QPP) is not supported: the guide assumes every contribution went
        to CPP. Your answers are saved with your plan when you close this window.
      </p>
    </div>
  );
}
