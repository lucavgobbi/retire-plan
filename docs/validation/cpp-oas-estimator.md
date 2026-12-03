# CPP and OAS Estimator Cross-Check

Automated tests pin the engine results below. The manual comparison with the Canadian
Retirement Income Calculator (CRIC) is pending.

These four fictional profiles use calendar year 2026, the bundled CPP and OAS tables, 3% wage growth, 2% CPI, and January claim boundaries. All amounts are in Canadian dollars. Use the 2026-dollar results to compare with the Canadian Retirement Income Calculator (CRIC). Divide the corresponding annual CPP or basic OAS result by 12 to enter a monthly amount in the last column. Compare OAS before any GIS or recovery tax. [Canadian Retirement Income Calculator](https://www.canada.ca/en/services/benefits/publicpensions/cpp/retirement-income-calculator.html)

## Profile inputs

Every earnings range below includes its first and last calendar years. Historical amounts use that calendar year's published YMPE or YAMPE. The percentages specify every year within each range. The CPP future earnings stop age is the first age with no projected contributions.

| Profile              | Birth month and year | CPP earnings through 2025                                                             | Earnings from 2026 and CPP start age                                                                                                                              | Child-rearing                                                 | OAS residence at 65 |
| -------------------- | -------------------- | ------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- | ------------------- |
| A. Maximum earner    | January 1961         | 100% of YMPE in 1979–2023 and 100% of YAMPE in 2024–2025 ($73,200 and $81,200).       | No earnings from 2026. Start at 65 (2026).                                                                                                                        | No children.                                                  | 40 years            |
| B. Average earner    | January 1966         | Zero in 1984–1987 and 60% of YMPE in 1988–2025.                                       | 60% of YMPE from 2026 through the year before claiming. Run ages 60 (2026), 65 (2031), and 70 (2036) separately. Stop work at the selected start age in each run. | No children.                                                  | 25 years            |
| C. Late starter      | January 1971         | Zero in 1989–2000 and 50% of YMPE in 2001–2025.                                       | 50% of YMPE in 2026–2030. Stop work at 60 (2031) and start CPP at 65 (2036).                                                                                      | No children.                                                  | 40 years            |
| D. Primary caregiver | January 1976         | 80% of YMPE in 1994–2008 and 2011–2025. Use 20% in 2009 and 2010 ($9,260 and $9,440). | 80% of YMPE in 2026–2040. Stop work and start CPP at 65 (2041).                                                                                                   | One child born January 2008. Primary caregiver through age 6. | 30 years            |

The engine uses ratio-based future earnings in all profiles, with a zero ratio for A. All four live in Canada at 65, qualify as Canadian citizens or legal residents, and start OAS at 65. D's two lower-earning years fit inside the general CPP drop-out, so the child-rearing exclusion adds no payment in this profile.

## Entering the profiles in CRIC

1. In General Information, use the birth month and year above and select Female for the life-expectancy prompt. Set a $30,000 annual retirement income goal and end the projection at age 100. Current earned income is $0 for A and B at 60, $44,760 for B at 65 or 70, $37,300 for C, and $59,680 for D. Use the closest offered value if the field only offers a list. Leave employer pensions, savings, and other income at zero. [CRIC General Information](https://srv111.services.gc.ca/generalinfo/index)
2. Select CPP and answer No to the Statement of Contributions question. Choose the option to estimate from expected earnings. Enter the age-band values below where prompted. Set the CPP start age from the profile table and answer No to working after starting CPP. CRIC rounds earnings to the options in its lists and offers no separate entry for the child-rearing provision. [CRIC CPP form](https://srv111.services.gc.ca/cpp/index)
3. In OAS, answer Yes to living in Canada. Answer Yes to at least 40 years of residence for A and C. Answer No for B and D and enter 25 or 30 years, respectively. Use no international social security agreement and no spouse or partner income if prompted. Use age 65 for the start. If the tool shows a different minimum age, record it with the result because it affects the comparison. The published OAS eligibility age is 65. [CRIC OAS form](https://srv111.services.gc.ca/oas/index) · [Service Canada OAS eligibility](https://www.canada.ca/en/services/benefits/publicpensions/old-age-security/eligibility.html)

The age bands express annual earnings on a 2026 wage basis using the $74,600 YMPE. Each value is rounded to the closest CRIC earnings option. If CRIC splits an age band at your current age, average the exact profile earnings ratios over the years it asks for, multiply by $74,600, and choose the nearest option. For A's CPP2 years, use the YAMPE divided by the YMPE for that year as the ratio.

| Profile and CPP claim age |   18–34 |   35–44 |   45–49 |   50–54 |   55–59 |   60–64 |   65–69 |
| ------------------------- | ------: | ------: | ------: | ------: | ------: | ------: | ------: |
| A, 65                     | $74,600 | $74,600 | $74,600 | $74,600 | $74,600 | $78,100 |      $0 |
| B, 60                     | $35,000 | $45,000 | $45,000 | $45,000 | $45,000 |      $0 |      $0 |
| B, 65                     | $35,000 | $45,000 | $45,000 | $45,000 | $45,000 | $45,000 |      $0 |
| B, 70                     | $35,000 | $45,000 | $45,000 | $45,000 | $45,000 | $45,000 | $45,000 |
| C, 65                     | $10,000 | $35,000 | $35,000 | $35,000 | $35,000 |      $0 |      $0 |
| D, 65                     | $55,000 | $60,000 | $60,000 | $60,000 | $60,000 | $60,000 |      $0 |

The exact averages behind these entries are the figures in the table before rounding to a CRIC option. For A's 60–64 band, the average ratio of 2021–2025 is 1.0415 (100% of YMPE in 2021–2023, then YAMPE divided by YMPE of 1.0686 in 2024 and 1.1388 in 2025), which gives **$77,695**: choose the closest CRIC option ($78,100). For the other profiles the computed averages are B $34,228 and $44,760, C $10,971 and $37,300, and D $54,414 and $59,680; each is closest to the option shown. A band that does not appear above is $0.

## Engine results

The engine regression tests pin the CPP amounts in both dollar bases and the OAS amount in the claim year. The 2026-dollar OAS amounts apply each residence fraction to the bundled 2026 reference rate. The last column is for the manual comparison; no official figure has been recorded.

| Profile | Benefit and claim age | Engine at claim | Engine in 2026 dollars | Official CRIC result         |
| ------- | --------------------- | --------------: | ---------------------: | ---------------------------- |
| A       | CPP at 65 (2026)      |       $1,507.64 |              $1,507.64 | pending — to be run manually |
| A       | OAS at 65 (2026)      |         $762.50 |                $762.50 | pending — to be run manually |
| B       | CPP at 60 (2026)      |         $575.11 |                $575.11 | pending — to be run manually |
| B       | CPP at 65 (2031)      |       $1,100.28 |                $996.56 | pending — to be run manually |
| B       | CPP at 70 (2036)      |       $1,881.05 |              $1,543.12 | pending — to be run manually |
| B       | OAS at 65 (2031)      |         $526.16 |                $476.56 | pending — to be run manually |
| C       | CPP at 65 (2036)      |         $835.99 |                $685.80 | pending — to be run manually |
| C       | OAS at 65 (2036)      |         $929.48 |                $762.50 | pending — to be run manually |
| D       | CPP at 65 (2041)      |       $2,123.54 |              $1,577.82 | pending — to be run manually |
| D       | OAS at 65 (2041)      |         $769.67 |                $571.88 | pending — to be run manually |

## How to run

```sh
# from the repository root
npm test -w packages/engine -- crosscheck   # pins the engine results above
npm test -w packages/engine                  # full engine suite
```

To complete the comparison, enter each profile in CRIC as described above, replace
"pending — to be run manually" with the monthly result and the date, and record any
difference with its cause. CRIC works from age bands and has no child-rearing input, so
differences of a few percent are expected for profiles that CRIC cannot represent exactly.

## Limitations

- The profiles use one wage growth (3%), CPI (2%) and January boundaries, so they check
  the arithmetic against published rules, not a person's real claim month.
- The estimator excludes QPP, couples, disability, the Post-Retirement Benefit, pension
  sharing and survivor benefits. See [assumptions](../assumptions.md).
