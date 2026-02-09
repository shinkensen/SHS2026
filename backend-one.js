import express from 'express';
import { Client } from '@notionhq/client';
import 'dotenv/config';
import nodemailer from 'nodemailer';
import {getJson} from 'serpapi'
const app = express();
app.use(express.json());

const getEnv = (key) => process.env[key]?.trim();

const notionApiKey = getEnv('NOTION_API_KEY');
const notionDatabaseId = getEnv('NOTION_DATABASE_ID');
const aiApiKey = getEnv('AI_API_KEY');
const emailUser = getEnv('email');
const emailPass = getEnv('pass');
const searchKey = getEnv('search_api_key');
if (!notionApiKey || !notionDatabaseId) {
    console.error(
        'Missing Notion configuration. Set NOTION_API_KEY and NOTION_DATABASE_ID in your environment.'
    );
}
const extractAiText = (aiResult) => {
    if (!aiResult) return 'their recent work';
    if (typeof aiResult === 'string') return aiResult;
    if (aiResult.output_text) return aiResult.output_text;

    const messageOutput = aiResult?.output?.find((o) => o?.type === 'message');
    const messageText = messageOutput?.content
        ?.map((c) => c?.text || c?.text?.value || '')
        .join('')
        .trim();
    if (messageText) return messageText;

    const outputText = aiResult?.output?.[0]?.content?.find((c) => c?.type === 'output_text')?.text;
    if (outputText) return outputText;

    const legacyMessageText = aiResult?.choices?.[0]?.message?.content;
    if (legacyMessageText) return legacyMessageText;

    return 'their recent work';
};

const makeCall =  async (professor,searchResults) =>{
    if (!aiApiKey) {
        console.error('Missing AI_API_KEY');
        return 'their recent work';
    }
    const response = await fetch('https://ai.hackclub.com/proxy/v1/responses', {
    method: 'POST',
    headers: {
        'Authorization': aiApiKey.startsWith('Bearer ') ? aiApiKey : `Bearer ${aiApiKey}`,
        'Content-Type': 'application/json',
    },
    body: JSON.stringify({
        model: 'google/gemini-3-flash-preview',
        input: "You are writing a short research phrase to fill ${research} in an email to professor " + professor + ". Use the search results to pick ONE specific research topic or paper title. Return ONLY the research phrase (no quotes, no extra text). 6-20 words. Search results:\n" + searchResults,
        max_output_tokens: 256,
    }),
    });

    const bodyText = await response.text();
    if (!response.ok) {
        console.error('AI call failed:', bodyText);
        return 'their recent work';
    }
    const result = JSON.parse(bodyText);
    console.log(result);
    return result;
} 

const notion = new Client({ auth: notionApiKey });
const emailTemplate = (name, field, research) => {
    return [
        `Dear ${name},`,
        '',
        'Hello, my name is Govind Nair, and I am a current sophomore at Adlai E. Stevenson High School.',
        '',
        `I am really interested in doing research in the ${field} field, and was intrigued by your work on ${research}!`,
        '',
        'I am emailing to you today to ask if you would be open to letting me shadow you in your research? I aspire to understand the process of research from an academic standpoint, with my ultimate goal being to gain experience that I can use to build out my own projects and eventually do my own research. I am proficient in AI/ML tools',
        'like Keras, Pytorch, and MatPlotLib while also being excellent at full stack development (React, Node, Postgre, CICD with GH Actions, Docker, I have built apps with a lot of technologies so I am very well versed) (I frequently attend hackathons at colleges like Michigan State for SpartaHacks 11).',
        '',
        'If you would be interested, please send me a time and date in which you would be available for a quick call!',
        '',
        'Best Regards,',
        'Govind Nair',
    ].join('\n');
};
const sendEmail = (emailTo,contents)=>{
    if (!emailUser || !emailPass) {
        console.error('Missing email credentials (email/pass). Skipping send.');
        return;
    }
    let transporter = nodemailer.createTransport({
    service: 'gmail',
    auth: {
        user: emailUser,
        pass: emailPass
    }
    });

    let mailOptions = {
    from: "Govind Nair" + `<${emailUser}>`,
    to: emailTo,
    subject: 'Shadowing Research - Govind Nair',
    text: contents
    };

    transporter.sendMail(mailOptions, function(error, info){
    if (error) {
        console.log(error);
    } else {
        console.log(emailTo + ' Email sent: ' + info.response);
    }
    });
}
const extractDatabaseId = (value) => {
    if (!value) return value;

    const match = value.match(/[0-9a-fA-F]{32}/);
    if (match) {
        const compact = match[0];
        return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}`;
    }

    const compact = value.replace(/-/g, '');
    if (/^[0-9a-fA-F]{32}$/.test(compact)) {
        return `${compact.slice(0, 8)}-${compact.slice(8, 12)}-${compact.slice(12, 16)}-${compact.slice(16, 20)}-${compact.slice(20)}`;
    }

    return value;
};

const isValidDatabaseId = (value) => {
    if (!value) return false;
    return /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/.test(
        value
    );
};

const queryDatabase = async (databaseId) => {
    const normalizedId = extractDatabaseId(databaseId);

    if (!isValidDatabaseId(normalizedId)) {
        const error = new Error(
            'Invalid Notion database ID. Provide the database ID (UUID) or a full database URL.'
        );
        error.status = 400;
        error.code = 'invalid_database_id';
        error.normalizedId = normalizedId;
        throw error;
    }

    if (typeof notion?.databases?.query === 'function') {
        return notion.databases.query({ database_id: normalizedId });
    }

    const response = await fetch(`https://api.notion.com/v1/databases/${normalizedId}/query`, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${notionApiKey}`,
            'Notion-Version': '2022-06-28',
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({}),
    });

    const data = await response.json();

    if (!response.ok) {
        const error = new Error(data?.message || 'Notion query failed');
        error.status = response.status;
        error.code = data?.code || 'unknown_error';
        error.request_id = data?.request_id;
        throw error;
    }

    return data;
};
const call = async () => {
    if (!notionApiKey || !notionDatabaseId) {
        return {
            error: 'Missing Notion configuration. Set NOTION_API_KEY and NOTION_DATABASE_ID.',
        };
    }

    try {
        const response = await queryDatabase(notionDatabaseId);

        return (response);
    } catch (error) {
        const status = error?.status || 500;
        const code = error?.code || 'unknown_error';
        const message = error?.message || 'Notion query failed';
        const requestId = error?.request_id || error?.requestId;

        console.error('Notion query failed:', {
            status,
            code,
            message,
            requestId,
        });

        return ({
            error: message,
            code,
            requestId,
            normalizedId: error?.normalizedId,
        });
    }
}

let resp = await call();
if (!resp?.results) {
    console.error('Notion response missing results:', resp);
    process.exit(1);
}
resp = resp.results;
console.log(`Notion rows: ${resp.length}`);
console.log(JSON.stringify(resp, null, 2));
console.log(resp[0]?.properties?.Name);
let count =0;
let searchResults;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const randomDelayMs = () => 240000 + Math.floor(Math.random() * 120000);
const sentEmails = new Set();
const skipStatuses = new Set(['sent', 'emailed', 'done', 'completed', 'waiting', 'error']);

const updateNotionStatus = async (pageId, statusName) => {
    if (!notionApiKey) return;
    try {
        await notion.pages.update({
            page_id: pageId,
            properties: {
                Status: {
                    status: {
                        name: statusName,
                    },
                },
            },
        });
    } catch (error) {
        console.error('Failed to update Notion status:', error);
    }
};

const run = async () =>{
    const statusCounts = resp.reduce((acc, element) => {
        const status =
            element.properties.Status?.status?.name ||
            element.properties.Status?.select?.name ||
            element.properties.Status?.name ||
            'MISSING_STATUS';
        const key = status.toLowerCase();
        acc[key] = (acc[key] || 0) + 1;
        return acc;
    }, {});
    console.log('Status counts:', statusCounts);

    const eligible = resp.filter((element) => {
        const name = element.properties.Name?.title?.[0]?.plain_text;
        const field = element.properties.Specifics?.rich_text?.[0]?.plain_text;
        const email = element.properties.Email?.email;
        const status =
            element.properties.Status?.status?.name ||
            element.properties.Status?.select?.name ||
            element.properties.Status?.name;
        if (status && skipStatuses.has(status.toLowerCase())) return false;
        if (!name || !field || !email) return false;
        if (sentEmails.has(email)) return false;
        return true;
    });

    if (eligible.length === 0) {
        console.log('No eligible professors found (all are skipped by status or missing data).');
        const statusSample = resp.slice(0, 5).map((element) => {
            const status =
                element.properties.Status?.status?.name ||
                element.properties.Status?.select?.name ||
                element.properties.Status?.name;
            return status || 'MISSING_STATUS';
        });
        console.log('Sample statuses:', statusSample);
        return;
    }

    for (const element of eligible){
        
        const name = element.properties.Name?.title?.[0]?.plain_text;
        const field = element.properties.Specifics?.rich_text?.[0]?.plain_text;
        const email = element.properties.Email?.email;
        const status =
            element.properties.Status?.status?.name ||
            element.properties.Status?.select?.name ||
            element.properties.Status?.name;
        if (status && skipStatuses.has(status.toLowerCase())) continue;
        if (!name || !field || !email) continue;
        if (sentEmails.has(email)) continue;
        count++;
        let searchDetails ="";
        try {
            const json = await getJson({
                engine: "google_scholar",
                hl: "en",
                q: name,
                api_key: searchKey
            });
            searchResults = json["organic_results"]?.slice(0,3) ?? [];
            searchResults.forEach((element) => {
                searchDetails +="Title: " + element.title + "\tSnippet: " + element.snippet+"\tLink: " + element.link +"\n";
            });
            const ai = await makeCall(name,searchDetails);
            console.log(ai)
            const research = extractAiText(ai);
            const emailBody = emailTemplate(name,field,research);
            console.log(emailBody);

            sendEmail(email,emailBody);
            sentEmails.add(email);
            await updateNotionStatus(element.id, 'Waiting');
        } catch (err) {
            console.error('SerpApi failed:', err);
        }

        const delayMs = randomDelayMs();
        await sleep(delayMs);
    };
}
run();
//sendEmail("govind@i-am-a.dev","Hello!");