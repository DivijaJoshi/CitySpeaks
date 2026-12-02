import { GoogleGenAI } from '@google/genai';
import AppError from '../utils/AppError.js';
import logger from '../utils/logger.js';

export const geminiCall = async (issue, nearbyIssues = [], domains) => {
    const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY });

    let nearbyIssuesList = '';

    if (nearbyIssues.length > 0) {
        nearbyIssuesList = nearbyIssues
            .map((issue) => {
                return `ID: ${issue._id} | Title: ${issue.title} | Description: ${issue.description} | Status: ${issue.status}`;
            })
            .join('\n');
    }

    nearbyIssuesList = nearbyIssuesList || 'No nearby issues found';

    // domains={'domainName':'domainId'} format

    let domainList = '';
    if (Object.keys(domains).length > 0) {
        domainList = Object.keys(domains)
            .map((name) => `${name} id:${domains[name]}`)
            .join(', ');
    }

    domainList = domainList || 'General';

    const prompt = `You are an AI assistant for CitySpeaks, a civic issue reporting platform.
Analyse the following civic issue report and respond ONLY with a valid JSON object. No markdown, no explanation, no code blocks.

=== NEW ISSUE ===
Title: ${issue.title}
Description: ${issue.description}
Location: ${issue.location.address}


=== NEARBY EXISTING ISSUES(within 500m) ===
${nearbyIssuesList}

=== YOUR TASKS ===

TASK 1 - VALIDATE:
Determine if this is a genuine civic issue that belongs on a public civic reporting platform.
A valid civic issue is a real problem affecting public infrastructure, safety, sanitation, health, traffic, or community welfare.

Mark isValid as FALSE if:
- It is spam, gibberish, or test input (e.g. "asdfgh", "test 123", "hello world")
- It is a personal complaint unrelated to public infrastructure (e.g. "my neighbour is loud")
- It is offensive, abusive, or contains inappropriate content
- It is a commercial complaint (e.g. "this restaurant gave me bad food")
- It is completely vague with no actionable information (e.g. "everything is bad here")
- It is a political statement or opinion, not a reportable issue


Mark isValid as TRUE if:
- It reports a real infrastructure problem (pothole, broken road, damaged footpath)
- It reports a sanitation issue (overflowing garbage, blocked drain, open sewage)
- It reports a safety hazard (broken streetlight, fallen tree, exposed wiring)
- It reports a traffic issue (broken signal, missing signboard, road blockage)
- It reports a health/animal concern (stray animal menace, mosquito breeding, contaminated water)
- It reports a public facility issue (broken bench, damaged park, non-functional public toilet)



TASK 2 - DUPLICATE CHECK (only if isValid is TRUE and nearby issues exist):
Compare the new issue with the nearby existing issues listed above.
Consider it a duplicate if:
- The core problem being reported is the same or very similar
- It is at the same or very nearby location
- The existing issue is still "open" or "reopened" 

If a similar issue exists but is marked "resolved":

- Instead treat this as (possible recurrence or incomplete resolution)
- In the summary, mention it may be related to a previously reported issue and ask the user to check the linked resolved issue for updates and rate it if it's still a problem to reopen it.

Do NOT mark as duplicate if:
- The problems are different types even if nearby (e.g. pothole vs broken streetlight)
- The descriptions are superficially similar but refer to different specific problems


If duplicate is detected:
- Set isDuplicate = true
- Set duplicateIssueId to the matching issue ID
- Provide a helpful duplicateMessage like:
  "A similar issue has already been reported nearby. Please vote, rate or follow that issue to help increase its priority."


TASK 3 - CATEGORISE (only if isValid is TRUE and not a duplicate):
Assign exactly one domain from: ${domainList} based on the core nature of the issue. If it does not clearly fit into any domain, assign "General".
Return the exact domain name and its exact id as provided above. Do not modify or generate new ids.

Assign a severity score 1-5:
  1 = Minor inconvenience (faded signboard)
  2 = Moderate issue (garbage not collected for 2 days, broken bench)
  3 = Significant issue (large pothole causing accidents, blocked drain)
  4 = Serious issue (broken traffic signal, open manhole, fallen tree on road)
  5 = Critical/Emergency (exposed live wire, sewage overflow, major road collapse)

Generate 2-5 relevant searchable tags.

=== RESPOND WITH THIS EXACT JSON STRUCTURE ===
{
    "isValid": boolean,
    "invalidReason": "string explaining why invalid, or null if valid",
    "isDuplicate": boolean,
    "duplicateIssueId": "ObjectId string of the duplicate issue or null",
    "duplicateMessage": "string to show user if duplicate, e.g. 'A similar issue has already been reported nearby. Please vote on it to increase its priority.' or null",
    "domain": "one of the domain values or null if invalid/duplicate",
    "domainId": "exact domain id or null if invalid/duplicate",
    "severity": number 1-5 or null if invalid/duplicate,
    "tags": ["tag1", "tag2"] or [] if invalid/duplicate,
    "summary": "one concise sentence summarising the issue or null if invalid"
}

`;

    const response = await ai.models.generateContent({
        model: 'gemini-2.5-flash',
        contents: prompt,
        config: {
            temperature: 0.1,
            responseMimeType: 'application/json',
        },
    });

    try {
        return JSON.parse(response.text);
    } catch (error) {
        logger.error(
            { err: error, responseText: response.text },
            'Failed to parse Gemini response',
        );
        throw new AppError('Failed to parse gemini response ' + response.text, 500);
    }
};

export default geminiCall;
