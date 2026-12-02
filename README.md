# CitySpeaks

One problem we all face daily is in our city and neighborhood. Thousands of unresolved civic issues.
Potholes, dug up roads, saturated garbage, traffic signal failures, animal concerns. The list might never end. And there's no single solution to report it and get it fixed. How do we really get acknowledged that a civic issue is being taken care of? Nothing. What if we leave it to the public to report such civic problems in a platform and get it acknowledged by the authorities. We give people a voice to decide and vote to prioritize. Authorities can mark the issue as resolved but we leave it to people to decide if they are satisfied or not. A public centric approach for the people to make our daily life easier.

To solve this issue, I came up with CitySpeaks. A platform where:

1. Users can upload civic issues they are facing, optionally click a picture of the issue or add a description with location
2. Gemini analyses the problem, categorises it into a domain and prioritizes. Prevents irrelevant issues.
3. Users can see all issues and vote on them.
4. Maintain a public leaderboard of most voted issues that authorities can see
5. Maintain a leaderboard of Gemini analysed issues by severity
6. Authorities can mark an issue as resolved
7. Public rates the resolved issue after authority marks resolved - if at any point rating falls below a threshold, reopen the issue.
8. View average response time for an issue to be resolved by the authorities
9. View number of issues resolved, unresolved and reopened
10. Prevent duplicate issues to be posted so it's easier for authorities to prioritize
11. Users can discover issues using tags

---

## API Reference

All routes except `/api/auth/signup`, `/api/auth/login`, `/api/auth/refresh` and `/api/auth/logout` require a valid JWT access token in the `Authorization: Bearer <token>` header.

Rate limiting is applied on `/signup` and `/login` only - 20 requests per 15 minutes per IP.

### Auth - `/api/auth`

| Method | Endpoint | Auth | Body | Description |
|--------|----------|------|------|-------------|
| `POST` | `/signup` | No | `name`, `email`, `password`, `role`*, `domain`*, `adminkey`* | Register a new user. `role` defaults to `user`. Admin/superadmin signup requires `adminkey`. Admin signup requires `domain`. |
| `POST` | `/login` | No | `email`, `password` | Login. Returns `accessToken`. Sets `refreshToken` cookie. |
| `POST` | `/refresh` | No | — | Rotates refresh token. Returns new `accessToken`. Sets new `refreshToken` cookie. |
| `POST` | `/logout` | No | — | Blacklists both tokens. Clears `refreshToken` cookie. |

### User - `/api/user`

| Method | Endpoint | Auth | Body | Description |
|--------|----------|------|------|-------------|
| `POST` | `/createIssue` | Any authenticated | `title`, `description`, `location`, `image`* (multipart, max 3, JPG/PNG, 5MB each) | Create a new issue. Returns `roomId` to join via Socket.IO for analysis result. |
| `POST` | `/voteIssue/:id` | `user` | — | Toggle vote on an issue. Votes if not voted, removes vote if already voted. |
| `POST` | `/rateIssue/:id` | `user` | `rating` (1–5) | Rate a resolved issue. One rating per user per `ratingCycle`. |

### Issue - `/api/issue`

| Method | Endpoint | Auth | Query Params | Description |
|--------|----------|------|--------------|-------------|
| `GET` | `/getAllIssues` | Any authenticated | `domain`, `tag`, `cursorDate`, `cursorId`, `limit` (default 10, max 100) | Get all valid issues with cursor based pagination. Filter by domain or tag. |
| `GET` | `/getMostVotedIssues` | Any authenticated | — | Get top 10 most voted unresolved issues from the last 30 days. Cached in Redis, invalidated on every vote. |
| `GET` | `/getAILeaderboard` | Any authenticated | — | Get top 10 issues ranked by weighted priority score (severity, votes, reopened count, time). Recalculated every 5 min via BullMQ. |
| `GET` | `/getTrendingTags` | Any authenticated | — | Get top 10 trending tags ranked by growth score, votes, severity and recency. Recalculated every 30 min via BullMQ. |
| `GET` | `/avgResolutionTime` | Any authenticated | — | Get average time (in hours) taken to resolve issues. Cached in Redis, invalidated on every resolution. |
| `GET` | `/getCountByResolution` | Any authenticated | — | Get count of issues by status: `Resolved`, `Unresolved`, `Reopened`. Cached in Redis, invalidated on every status change. |

### Admin - `/api/admin`

| Method | Endpoint | Auth | Body | Description |
|--------|----------|------|------|-------------|
| `GET` | `/getDomains` | Any authenticated | — | Get all domains. |
| `POST` | `/createDomain` | `superadmin` | `name`, `description` | Create a new domain. Cached in Redis. |
| `DELETE` | `/deleteDomain/:id` | `superadmin` | — | Delete a domain. Removed from Redis cache. |
| `POST` | `/resolve/issue/:id` | `admin` / `superadmin` | `resolutionComment` | Resolve an issue. Admin can only resolve issues in their assigned domain. Superadmin can resolve any. |

### Socket.IO

| Event | Direction | Payload | Description |
|-------|-----------|---------|-------------|
| `joinRoom` | Client → Server | `roomId` | Join a room to receive analysis result for a created issue. |
| `issueAnalysisResult` | Server → Client | `{ success, message, data }` | Emitted when analysis completes successfully. |
| `issueAnalysisFailed` | Server → Client | `{ success, message }` | Emitted when analysis permanently fails after all retries. |
| `analysisStatus` | Server → Client | `{ success, message }` | Emitted when analysis is in progress, result has expired, or `roomId` is invalid. |

---

## Database Indexes

### Issues

| Index | Type | Purpose |
|-------|------|---------|
| `location` | `2dsphere` | Geospatial queries for nearby issues within 500m radius |
| `expiresAt` | TTL (`expireAfterSeconds: 900`) | Auto-delete invalid/duplicate issues 15 minutes after `expiresAt` is set |
| `analysisResult.status` | Single field | Filter valid/invalid/duplicate issues |
| `analysisResult.domain` | Single field | Filter issues by domain |
| `analysisResult.tags` | Single field | Filter issues by tag |
| `isResolved, averageRating` | Compound | Queried together by `reopenedIssuesWorker` to find issues to reopen |
| `votes` | Single field (desc) | Sort by votes for most voted leaderboard |
| `createdAt, _id` | Compound (desc) | Cursor based pagination |
| `embedding` | Atlas Vector Search | Semantic similarity search with cosine distance, filtered by `_id` |

### Votes

| Index | Type | Purpose |
|-------|------|---------|
| `issueId, userId` | Compound unique | Prevent duplicate votes.|

### Rating

| Index | Type | Purpose |
|-------|------|---------|
| `issueId, userId` | Compound unique | Prevent duplicate ratings per user |
| `issueId, ratingCycle` | Compound | Query ratings per cycle efficiently |

### Blacklist

| Index | Type | Purpose |
|-------|------|---------|
| `expiresAt` | TTL (`expireAfterSeconds: 0`) | Auto-delete expired blacklisted tokens |
| `token` | Single field | Fast lookup to check if a token is blacklisted |

---

## Features

### 1. Issue Reporting

Users report an issue with description, location and optional images up to 3.

For geocoding location, I have used Nominatim which is open source.

- Step 1: User types a location
- Step 2: Nominatim geocodes it to `{lat, lng}`
- Step 3: Save final location lat, lng, address to issues DB
- Step 4: Set `isAnalysed` as false initially (worker sets it true after analysis complete)
- Step 5: If image is provided in input, it is saved in Cloudinary. `imageURI` and `cloudinaryPublicId` are saved to DB
- Step 6: All existing domains are fetched from Redis cache, instead of fetching every time from DB for each issue
- Step 7: `roomId` is generated, issue is sent for Gemini analysis with issue data, location, domains and `roomId`
- Step 8: `roomId` is returned to user immediately - user can join it to see analysis result

> **Thought Process:** Issue is saved to DB before analysis as `_id` is needed by worker for duplicate check. If we saved after analysis and worker crashed, issue would be lost.

> *Future Enhancement: Leaflet renders map with draggable pin → user adjusts pin if needed*

```mermaid
flowchart TD
    classDef api fill:#5B6EF5,color:#fff
    classDef queue fill:#9B59B6,color:#fff
    classDef db fill:#27AE60,color:#fff
    classDef cache fill:#E67E22,color:#fff
    classDef decision fill:#2E86C1,color:#fff

    A([User POST /createIssue]):::api --> B[Geocode via Nominatim]
    B --> C[Upload image to Cloudinary]
    C --> D[(Save Issue to MongoDB)]:::db
    D --> E[Fetch domains from Redis]:::cache
    E --> F[Generate roomId\nCache in Redis 24h]:::cache
    F --> G[[Add job to BullMQ Queue]]:::queue
    G --> H([Return roomId to user]):::api

    G --> I[Worker picks up job]:::queue
    I --> J[Generate Xenova embedding\ntitle + description]
    J --> K{Nearby issues\nwithin 500m?}:::decision
    K -- Yes --> L[Atlas Vector Search\ntop 5 with similarity >= 0.7]:::db
    K -- No --> M
    L --> M[Save embedding to DB]:::db
    M --> N[[Gemini Analysis]]
    N --> O{Valid?}:::decision
    O -- Invalid/Duplicate --> P[Set expiresAt\nTTL deletes in 15min\nDelete Cloudinary image]:::db
    O -- Valid --> Q[Save analysisResult\nSet isAnalysed = true]:::db
    Q --> R[Cache result in Redis 15min\nSet analysisDone flag 24h]:::cache
    P --> R
    R --> S([Emit via Socket.IO to roomId]):::api
```

---

### 2. AI Powered Issue Analysis

Newly created issue is queued for processing in background.

- Step 1: Gemini validates if issue is valid or genuine
- Step 2: Gemini assigns a domain from predefined set of domains set by superadmin
- Step 3: Gemini understands context of issue and assigns a severity score from (1–5)
- Step 4: Gemini generates 2–5 searchable tags
- Step 5: Gemini checks for duplicate by comparing with possible duplicates using duplicate detection logic below
- Step 6: Invalid/Duplicate issues are auto-deleted after 15 minutes using MongoDB TTL indexing

---

### 3. Duplicate Detection

Before Gemini is called, issues go through a 2-layer process.

> **Thought Process:** If all issues (suppose thousands) are sent to Gemini for comparing duplicates, it would exceed the token limit or context window of Gemini. So we find the top 5 candidates for similarity and only send these to Gemini for comparing.

**Step 1 - Location Proximity**

First we find all issues within a 500m radius using a Geospatial query.

**Step 2 - Semantic Similarity**

We find sentence vector embeddings for each issue. For this I used `@xenova/transformers`, instead of using cloud APIs or Universal Sentence Encoder (USE). MongoDB Atlas vector auto embedding could also be used for this, but it uses tokens per word to generate embedding, which is very expensive for a large number of issues.

Why I chose vector embeddings and Xenova:
- Xenova runs locally without heavy external dependencies, and has higher accuracy
- For each issue, using API calls would be expensive when there are thousands of issues
- Using other ways like keyword based approach would not be sufficient for context based similarity

Working Flow:
1. We get vector embeddings for the title and description of issue — `getSentenceEmbedding(title + " " + description)`
2. Find nearby issues within 500m radius and store in array
3. If array size > 0, calculate cosine-similarity by comparing vector embeddings for each nearby issue with the newly created issue
4. If similarity score > 0.7, consider as possible duplicate and sort in descending order of similarity
5. Store calculated embeddings in DB so it doesn't have to be recalculated for new comparisons
6. Send only the top 5 most similar matches based on similarity score to Gemini for analysis
7. Gemini does the final check to find duplicate issues

Initial approach for comparing vectors:
- Initially I used `compute-cosine-similarity` library to compare and calculate vector similarity scores
- Later I realised MongoDB Atlas has built-in vector search capabilities
- So instead of loading all issues in memory and comparing them, Atlas can efficiently compare them using a vector search index
- Hence I created a vector search index on the `embedding` field with filter set to `_id`

Atlas Vector Search Index Configuration:
```
Vector Path:   embedding
Dimensions:    384 (Xenova generates)
Similarity:    cosine
Filter Path:   _id
```

Issues are pre-filtered as per geo query then compared using Atlas vector search.

> Instead of sending all issues for comparison, semantic similarity score and location proximity improves the performance and is more efficient.

Gemini analyses if issue already exists and redirects user to support the issue to vote.

```mermaid
flowchart TD
    classDef db fill:#27AE60,color:#fff
    classDef decision fill:#2E86C1,color:#fff
    classDef gemini fill:#9B59B6,color:#fff

    A([New Issue Created]) --> B[Generate Xenova embedding\ntitle + description]
    B --> C[Geo query: issues within 500m]:::db
    C --> D{Any nearby\nissues?}:::decision
    D -- No --> G
    D -- Yes --> E[Atlas Vector Search\nfiltered by nearby _ids\nnumCandidates=100, limit=5]:::db
    E --> F[Filter similarity >= 0.7\nSort descending]
    F --> G[[Send top 5 candidates\nto Gemini]]:::gemini
    G --> H{Gemini verdict}:::decision
    H -- Duplicate --> I([Mark duplicate\nSet duplicateIssueId])
    H -- Valid --> J([Mark valid\nAssign domain, severity, tags])
    H -- Invalid --> K([Mark invalid])
```

---

### 4. Asynchronous Processing with BullMQ and Socket.IO

Gemini analysis and embedding generation takes some time which may block the HTTP response and it would time out.

To solve this, the API returns immediately with a `roomId`. User can join the `roomId` via Socket.IO to see the result.

Server handles this in the following ways:
- Immediately after worker processes, it saves analysis result to DB
- Result is also cached in Redis with TTL of 15 min, so in case user joins late, result is not lost but can be fetched from Redis cache - instead of a DB call, we get it from cache first
- We set `analysisDone` flag as `true` with TTL of 24 hrs
- If user joins room with result cache expired, server knows analysis was done and tells user to use GET API, instead of waiting forever
- If cache not expired and `analysisDone` flag is false, tell user analysis is in progress. If analysis fails, users who join late get a failure response instead of waiting forever
- `roomId` is cached in Redis with TTL 24 hrs after issue creation, so `joinRoom` can validate the `roomId` before joining and prevent infinite wait time for user

```mermaid
flowchart TD
    classDef api fill:#5B6EF5,color:#fff
    classDef cache fill:#E67E22,color:#fff
    classDef decision fill:#2E86C1,color:#fff

    A([Client emits joinRoom roomId]):::api --> B{roomExists\nin Redis?}:::decision
    B -- No --> C([Emit analysisStatus\nInvalid roomId]):::api
    B -- Yes --> D{Result cache\nexists?}:::decision
    D -- Yes --> E([Emit issueAnalysisResult]):::api
    D -- No --> F{analysisDone\nflag?}:::decision
    F -- failed --> G([Emit issueAnalysisFailed]):::api
    F -- true --> H([Emit analysisStatus\nFetch via GET API]):::api
    F -- not set --> I([Emit analysisStatus\nAnalysis in progress...])
```

---

### 5. Dynamic Worker Scaling (WorkerManager)


Initialize number of minimum, maximum workers and maximum jobs allowed to handle per worker at once.

```
MIN_WORKERS         = 1
MAX_WORKERS         = 5
MAX_JOBS_PER_WORKER = 2
```

Every 10 seconds, check for target worker count.

Target Worker Count logic:
1. Get all the waiting and active jobs of `IssueAnalyseQueue`
2. Total active job count = (waiting jobs + active jobs) per queue
3. No. of workers required = Total active job count / Maximum jobs allowed per worker
4. Ensure target worker doesn't exceed max workers and doesn't fall below limit of min worker count
5. Final formula:

```js
targetWorker = Math.min(
    Math.max(MIN_WORKERS, Math.ceil((activeJobs || 0) / MAX_JOBS_PER_WORKER)),
    MAX_WORKERS
)
```

- If target worker count is more than worker count - scale up and initialize new workers
- If target worker count is less than worker count - scale down by finding idle workers

> Idle workers = workers whose count of active jobs = 0, i.e. count of jobs currently being processed by a worker is 0.

Scale down workers one by one instead of all at once.

**Why BullMQ?**

It allows job retries and survives server restart as job history will be stored in Redis.

1. All failed jobs will be retried up to 3 times with exponential backoff (1s, 2s, 4s) before marked as failed
2. Completed jobs are kept for 24 hrs (last 1000), failed jobs are kept for 7 days
3. Implemented BullBoard to monitor jobs in real time
4. Currently the WorkerManager is more of an architectural pattern included for scale, not a current necessity.

```mermaid
flowchart TD
    classDef proc fill:#5B6EF5,color:#fff
    classDef decision fill:#2E86C1,color:#fff
    classDef action fill:#27AE60,color:#fff

    A([Server Start]):::proc --> B[Spawn MIN_WORKERS = 1]:::action
    B --> C[[Every 10s interval]]:::proc
    C --> D[Get waiting + active\njob counts from BullMQ]:::proc
    D --> E[targetWorkers = clamp\nceil jobs / MAX_JOBS_PER_WORKER\nbetween MIN and MAX]:::proc
    E --> F{target vs\ncurrent?}:::decision
    F -- target > current --> G[Scale Up\nSpawn new workers]:::action
    F -- target < current --> H{Any idle\nworkers activeJobs = 0?}:::decision
    F -- equal --> C
    H -- No --> C
    H -- Yes --> I[Close idle workers\none by one]:::action
    G --> C
    I --> C
```

---

### 6. Cursor Based (Keyset) Pagination

Issues can be discovered by tags from a set of predefined tags or domain decided by AI. This helps categorise the issue and find the trends in a better way.

Implemented cursor based pagination for `getAllIssues` API.

**Why Cursor Based Pagination?**

1. It allows infinite scrolling
2. Efficient for large or growing datasets which is the case for the issues model
3. Handles newly inserted issues, deleted issues and duplicates without any anomalies
4. It works well for ordered datasets (newest issues to older issues)

**Why not Offset/Skip Based or plain Time Based pagination?**

Offset based pagination works on skip and limit by scanning the entire database - it skips a few entries and returns data. It is very inefficient - if new issues are created or removed it will either skip or show duplicate issues.

Example:

```
skip(0)                                           skip(5)
limit(5)                                          limit(5)

Page 1                                            Page 2
newIssue  <- new issue added, user moves to p2    issue5  <- user sees duplicate!
issue10                                           issue4
issue9                                            issue3
issue8                                            issue2
issue6                                            issue1
issue5
```

Meanwhile, time based cursor pagination won't work if 2 issues are created at the same time — it will skip one of the issues.

Hence, I implemented cursor based (keyset) pagination using 2 keys: `createdAt` timestamp as well as `_id`.
(`createdAt` and `_id` are added as a compound index for pagination)

How it works:

For the first API hit, `cursorDate` and `cursorId` are undefined. Limit is set by frontend or 10 by default if no limit provided. Maximum limit allowed is 100.

1. Fetch all valid issues matching a given domain or tag if provided until `(limit+1)` is hit, sorted from newest to oldest
2. If number of issues fetched is more than limit count, that means more issues exist
3. Update the cursor date and id to the last issue's `createdAt` and `_id`
4. So last issue becomes the first issue of the next set of issues
5. Then we pop the last issue from the previously fetched issues and display to the user
6. This ensures no duplicate issues are visible to the user
7. Frontend keeps sending `cursorDate` and `cursorId` when user scrolls to fetch next set of issues until last issue is reached
8. If a new issue is created meanwhile, order of other issues is not affected. User needs to refresh to see new issue — exactly like the mechanism in an infinite scrolling feed

```mermaid
flowchart TD
    classDef api fill:#5B6EF5,color:#fff
    classDef db fill:#27AE60,color:#fff
    classDef decision fill:#2E86C1,color:#fff

    A([GET /getAllIssues]) --> B{cursorDate\n+ cursorId\npresent?}:::decision
    B -- No --> C[Query: all valid issues\nsorted createdAt desc, _id desc\nlimit + 1]
    B -- Yes --> D[Query: createdAt < cursorDate\nOR createdAt = cursorDate AND _id < cursorId\nlimit + 1]:::db
    C --> E{fetched >\nlimit?}:::decision
    D --> E
    E -- Yes --> F[hasNextPage = true\nnextCursor = last issue createdAt + _id\npop last issue]
    E -- No --> G[hasNextPage = false]
    F --> H([Return issues + nextCursor]):::api
    G --> H
```

---

### 7. Public Leaderboard

View most voted issues on a leaderboard.
Results are cached in Redis and invalidated immediately on every vote so votes are recalculated.

---

### 8. Weighted Scoring Model for AI Analysed Leaderboard

Gemini analyses issue severity and maintains a priority number.

Score depends on the following factors:

| Factor | Weightage |
|--------|-----------|
| Total votes | 30% |
| Time since posted | 10% |
| Reopened count | 20% |
| Severity score analysed by context | 40% |

The range for all these parameters vary widely:
- Total votes can be in thousands or more, or 10 or less — there's no definite limit
- Time since posted: if time increases, older issues should not take priority for leaderboard, so weightage is inversely proportional to time since posted. The range is also not definite, so we consider 30 days (a month) as a limit
- If reopened count increases, weightage of the issue increases. The range varies indefinitely
- Severity score is analysed by Gemini and is in the range of 1–5

As the range for each factor varies by a large amount, if one factor value increases a little it might lead to incorrect and unpredictable outcomes for the leaderboard. When features in a dataset have different scales and ranges, some features may dominate simply because they have larger values. Hence we normalise the factors to fall in a similar range (0 to 1).

Priority Score Formula:

```
priorityScore = votes * 0.3 + timeSincePosted * 0.1 + reopened * 0.2 + severity * 0.4
```

First we normalise the score for each factor to calculate the leaderboard.

**Thought Process - Normalisation Methods Explored**

**Min-Max Scaling**

This method would only work if upper and lower bounds of the dataset do not vary significantly, and the dataset has few or no outliers. But in case of features like votes and reopened count, upper and lower bounds can vary by a lot, so this method did not suit these features. However, for severity score having a fixed min and max bound, this can be used.

![Formula for min max scaling](assets/images/minMaxFormula.png)

```
where min = 1, max = 5, newMin = 0, newMax = 1

substituting values:
(v - 1) / (5 - 1) = (v - 1) / 4

Final formula for severity: (issue.analysisResult.severity - 1) / 4
```

**Z-Score Approach**

This would work if data is more normally distributed with minimum outliers. It can also produce negative values. So this did not suit as well.

**Logarithmic Scaling**

This method worked for votes and reopened count, as it is useful for data that has a wide range of values, because it compresses the variety in the data.

Instead of using `log(x)` I used `log1p(x)` i.e. `log(1+x)` because `log(0)` is undefined - if votes or reopened count is 0, it would lead to invalid results.

```
Normalisation formula for votes:          log1p(votes)
                                          but this ranges from (-inf to inf)
                                          we need range (0 to 1)

Final formula for votes:                  log1p(votes) / log1p(maxVotes)
Final formula for reopened count:         log1p(reopenedCount) / log1p(maxReopened)
```

**Exponential Decay**

I chose 30 days as a limit for an issue to start losing its relevance for the leaderboard. If an issue ages more than 30 days, newer issues should take priority. So priority score is inversely proportional to `timeSincePosted`.

```
Formula: Ae^(-kt)

where:  A = Initial starting amount at time zero
        e = Euler's number
        k = Decay factor
        t = Time

As the final range would be between 0 and 1:
  A = 1 (start amount gradually reaches 0 as time increases)
  k = 1/30 (score decays gradually over a period of 30 days)

Final formula: e^(-timeSincePosted / 30)
```

> Initial approach was to use `map()` to calculate the leaderboard metrics but this would lead to heavy computations being done in-memory, which is inefficient for thousands of issues as new objects will be created every time. So I optimised it to use an aggregation pipeline and calculate in MongoDB itself.

```mermaid
flowchart TD
    classDef db fill:#27AE60,color:#fff
    classDef cache fill:#E67E22,color:#fff
    classDef formula fill:#1A6B8A,color:#fff

    A([[leaderboardWorker every 5min]]) --> B[Get maxVotes + maxReopened\nfrom aggregation]:::db
    B --> C[Aggregation pipeline\non valid unresolved issues]:::db
    C --> D[votesScore\nlog1p votes / log1p maxVotes]:::formula
    C --> E[reopenedScore\nlog1p reopened / log1p maxReopened]:::formula
    C --> F[severityScore\nseverity - 1 / 4]:::formula
    C --> G[normalizedTimeScore\ne ^ -t/30]:::formula
    D & E & F & G --> H[priorityScore\nvotes*0.3 + reopened*0.2\n+ severity*0.4 + time*0.1]
    H --> I[Sort desc, limit 10]
    I --> J[Cache in Redis 6min]:::cache
```

---

### 9. Trending Tags Logic

Trending tags should depend on factors like:
- What tags are gaining sudden popularity (increase in tag count)
- How fresh are the tags (should consider growth from last week to this week)
- Decay the overall score if issue ages more than 7 days
- What is the user engagement? (consider votes count)
- What is the severity of the issue (context of issue is also considered a factor)
- Age factor of issue (issue should be recently active)
- Trending tags leaderboard is calculated every 30 min and stored in Redis cache for 40 min
- 40 min TTL ensures a good buffer in case computations take time to update the leaderboard

Weightage assigned to each factor:

| Factor | Weightage |
|--------|-----------|
| `tagGrowthScore` | 50% |
| `normalisedVote` | 30% |
| `normalisedAvgSeverity` | 10% |
| `normalizedTimeScore` | 10% |

**Factors:**

**1) tagGrowthScore**

Tag growth score is calculated by finding the difference in tag count between last week and current week (`percentHike`), and multiplying it by the volume of tags in current week: `ln(1 + tagCountSpikeCurrentWeek)`

i.e. `percentHike * volume of tags (current week)`

Using only `percentHike` was leading to inconsistency in the final score:

```
Trend 1:                           Trend 2:
last week tag count  = 1           last week tag count  = 100
this week tag count  = 5           this week tag count  = 400
tag spike            = 4           tag spike            = 300
percentHike          = 400%        percentHike          = 300%
```

But Trend 2 is obviously gaining more popularity than Trend 1.

So for growth score, I used both growth rate and volume:
`percentHike * ln(1 + tagCountSpikeCurrentWeek)` - which rewards tags with higher volume for the current week.

**2) normalisedVote**

Calculate current week votes and max of current week votes for each tag to find the trend.

```
ln(1 + currentWeekVotes) / ln(1 + maxCurrentWeekVotes)
```

We normalise with log scaling:
- Ensures tags with large votes don't dominate
- Tags with low votes get a lower score
- Overall score falls within a range (0–1)

**3) normalisedAvgSeverity**

We take the average of the severity factor for all issues related to a particular tag. Higher severity ensures a higher score.

**4) normalizedTimeScore**

We find the most recently created issue for each tag, and apply an exponential decay function with `k = 1/7`. So issues aging more than 7 days get a lower score than recent issues.

```mermaid
flowchart TD
    classDef db fill:#27AE60,color:#fff
    classDef cache fill:#E67E22,color:#fff
    classDef formula fill:#1A6B8A,color:#fff

    A([[trendingTagsWorker every 30min]]) --> B[Get maxVotesCurrentWeek\nfrom aggregation]:::db
    B --> C[Unwind tags\nGroup by tag]:::db
    C --> D[tagGrowthScore\npercentHike * ln 1 + currentWeekSpike]:::formula
    C --> E[normalisedVote\nln 1+currentWeekVotes / ln 1+maxCurrentWeekVotes]:::formula
    C --> F[normalisedAvgSeverity\navgSeverity - 1 / 4]:::formula
    C --> G[normalizedTimeScore\ne ^ -t/7]:::formula
    D & E & F & G --> H[trendScore\ngrowth*0.5 + vote*0.3\n+ severity*0.1 + time*0.1]
    H --> I[Sort desc, limit 10]
    I --> J[Cache in Redis 40min]:::cache
```

---

### 10. Resolution Dashboard

View average time of resolution, resolution per issue, and reopened issues count.

---

### 11. JWT Authentication and RBAC

There are 3 roles:

| Role | Permissions |
|------|-------------|
| `user` | Can report issues, vote or rate them |
| `admin` | Can resolve issues assigned to their domain |
| `superadmin` | Manages domains, can resolve any issue, creates new domains |

**Auth Flow:**

Login:
1. Access token is returned to user with expiry `1d`
2. Refresh token is generated with expiry `7d` and set as a cookie

Accessing protected routes:
- Auth middleware verifies access token
- If valid → proceed
- If expired or invalid → check for refresh token in cookie
  - If refresh token is valid: old refresh token is blacklisted, new access token is returned to the user, new refresh key is set as cookie
  - If refresh token is invalid or blacklisted - user is asked to login again

Logout:
1. Access token and refresh token are checked - if present they are verified and added to the MongoDB Blacklist model with `expiresAt` set to current date
2. Blacklist model has TTL index on `expiresAt` field — tokens are auto-deleted from MongoDB, no manual cleanup needed
3. Refresh token cookie is cleared

Refresh Token:
1. Check if refresh token is present in cookies
2. If present, check if it is blacklisted
3. If blacklisted → ask user to login again
4. Else → generate new access and refresh tokens, return access token to user
5. New refresh key is set as cookie
6. Old refresh token is blacklisted

Token Rotation:
When the refresh endpoint is hit, the old refresh token is blacklisted and a new token is set as cookie - so the old token can't be used after logout or theft.

**RBAC:**

Domain based access: each admin is assigned a domain at signup from a predefined set of domains (e.g. `healthcare`, `general`). Only superadmin can create, edit or delete domains.

Creating new admins: admins and superadmins can only be created using an admin key or superadmin key.

```mermaid
flowchart TD
    classDef api fill:#5B6EF5,color:#fff
    classDef db fill:#27AE60,color:#fff
    classDef decision fill:#2E86C1,color:#fff
    classDef token fill:#A04000,color:#fff

    A([POST /login]):::api --> B{User exists?\nPassword match?}:::decision
    B -- No --> C([401 Invalid credentials]):::api
    B -- Yes --> D[Generate accessToken 1d\nRefreshToken 7d]:::token
    D --> E([Return accessToken\nSet refreshToken cookie]):::api

    F([Protected Route]):::api --> G{accessToken\npresent?}:::decision
    G -- Yes --> H{Valid and\nnot blacklisted?}:::decision
    H -- Yes --> I([next])
    H -- No --> J{refreshToken\nin cookie?}:::decision
    G -- No --> J
    J -- No --> K([401 Login again]):::api
    J -- Yes --> L{Valid and\nnot blacklisted?}:::decision
    L -- No --> K
    L -- Yes --> M[Blacklist old refreshToken\nGenerate new tokens]:::db
    M --> N([Set new cookie\nReturn new accessToken])

    O([POST /logout]):::api --> P[Verify both tokens\nInsert to Blacklist with expiresAt]:::db
    P --> Q([Clear cookie 200 OK]):::api
```

---

### 12. Issue Resolution by Authorities

Admins can mark any valid issue as resolved within their assigned domains. Superadmins can resolve any issue irrespective of domain.

Flow:
- Admin calls resolve endpoint
- Validate issue - reject if duplicate or invalid
- If domain of admin matches, or admin is superadmin - resolve issue and save resolution history with details: `resolvedBy`, `resolvedAt`, `resolutionComment`
- Invalidate Redis cache for average resolution time immediately so it can be recalculated

```mermaid
flowchart TD
    classDef api fill:#5B6EF5,color:#fff
    classDef db fill:#27AE60,color:#fff
    classDef decision fill:#2E86C1,color:#fff
    classDef worker fill:#8E44AD,color:#fff

    A([Admin POST /resolve/:id]):::api --> B{Issue valid\nand analysed?}:::decision
    B -- No --> C([400/404 Error]):::api
    B -- Yes --> D{Domain match\nor superadmin?}:::decision
    D -- No --> E([403 Forbidden]):::api
    D -- Yes --> F[Set isResolved=true\nPush resolutionHistory]:::db
    F --> G[Invalidate Redis\navgResolutionTime + countByResolution]
    G --> H([200 Resolved]):::api

    H --> I([User POST /rateIssue/:id]):::api
    I --> J{Already rated\nthis cycle?}:::decision
    J -- Yes --> K([400 Already rated]):::api
    J -- No --> L[Save rating\nRecalculate averageRating]:::db

    M([[reopenedIssuesWorker every 30min]]):::worker --> N{avgRating < 2.5\nAND ratingsCount >= 10%\nof votes?}:::decision
    N -- No --> O([Skip])
    N -- Yes --> P[Set status=reopened\nInc reopenedCount + ratingCycle\nReset rating fields]:::db
    P --> Q[Invalidate countByResolution cache]
```

---

### 13. User-Centric Rating System (Reopening Issue Logic)

After authority marks issue as resolved, users can rate it with a rating (1–5) based on their satisfaction level.

Flow:
- User submits rating
- Rating is tied to a `ratingCycle` - each time an issue is reopened and resolved again, the rating cycle is incremented. In each cycle, a user can only rate once. User is allowed to rate again in the next cycle
- Average rating is calculated on every new rating using `totalRating` and `ratingCount` which is updated every time in DB
- Background worker (`reopenedIssuesWorker`) runs periodically every 30 min - if average rating falls below threshold `2.5` and minimum rating count is more than or equal to 10% of total votes on the issue, the issue is automatically marked as reopened, reopened count is incremented and a new rating cycle begins

This allows the public the final say on whether the resolution was satisfactory.

---

### 14. Average Resolution Time Dashboard

This tracks how quickly the authorities resolved issues on average, so superadmins can monitor and users get clarity.

- Using aggregation pipelines, average of `(resolvedAt - createdAt)` is calculated. Only the first time resolution is considered for this
- Results are cached in Redis, invalidated immediately when a new issue is resolved and recalculated

---

### 15. Resolution Stats Dashboard

This dashboard tracks live count of issues by category: resolved, open or reopened.

- Results are cached in Redis, invalidated immediately when any issue state changes between resolved or reopened

---

### 16. Graceful Shutdown

On `SIGINT` or `SIGTERM`, the server shuts down cleanly instead of terminating abruptly.

- Mongoose disconnects from MongoDB
- Redis client quits
- HTTP server stops accepting new connections and closes

This ensures in-flight requests are completed and no connections are left hanging.

---

### 17. Rate Limiting

Auth routes (`/api/auth`) are rate limited using `express-rate-limit`.

- 20 requests per 15 minutes per IP
- Prevents brute force attacks on login and signup endpoints

---

### 18. Request Validation

A custom `validate` middleware runs on all routes that accept a request body.

- Rejects requests with fields not in `allowedFields` — prevents unexpected data from reaching controllers
- Rejects requests missing any field in `requiredFields` — returns a clear error listing all missing fields

---

### 19. Cloudinary Image Cleanup

When an issue is marked invalid or duplicate after Gemini analysis, the uploaded image is automatically deleted from Cloudinary.

- Worker fetches `cloudinaryPublicId` from DB after analysis
- Calls `cloudinary.uploader.destroy` to remove the image
- Prevents orphaned images from accumulating in Cloudinary storage

---

### 20. Redis Caching Strategy

Two separate `ioredis` clients are initialised at startup:

| Client | Purpose |
|--------|---------|
| `client` | Application caching - domains, leaderboards, analysis results, resolution stats |
| `bullMQClient` | BullMQ job queue - requires `maxRetriesPerRequest: null`, cannot share with app client |

Both connect to the same Redis Cloud instance via `REDIS_URL`.

**What is cached and for how long:**

| Key | Type | TTL | Invalidated On |
|-----|------|-----|----------------|
| `domains` | Hash (field: name -> value: _id) | Permanent (no TTL) | Domain created or deleted |
| `mostVotedIssues` | String (JSON) | No TTL | Every vote toggle |
| `aiLeaderboard` | String (JSON) | 6 min | Recalculated every 5 min by BullMQ worker |
| `trendingTags` | String (JSON) | 40 min | Recalculated every 30 min by BullMQ worker |
| `avgResolutionTime` | String (JSON) | No TTL | Every issue resolution |
| `countByResolution` | String (JSON) | No TTL | Every status change (resolve/reopen) |
| `result:<roomId>` | String (JSON) | 15 min | Expires naturally |
| `analysisDone:<roomId>` | String (`true`/`failed`) | 24 hrs | Expires naturally |
| `room:<roomId>` | String | 24 hrs | Expires naturally |

**Domain caching:**

Domains are stored as a Redis hash (`hset domains <name> <_id>`). On every `createIssue` call, domains are fetched from the hash instead of querying MongoDB - since domains rarely change, this avoids a DB round-trip on every issue creation.

- On `createDomain`: new field is added to the hash
- On `deleteDomain`: field is removed from the hash with `hdel`
- On server start: if hash is empty, all domains are loaded from DB and written to Redis with `Promise.all`

**Analysis result caching:**

After a worker completes Gemini analysis, the result is written to Redis with a 15-min TTL. When a user joins the Socket.IO room:
- If result cache exists - emit result immediately without a DB call
- If result cache expired but `analysisDone` flag exists - tell user to use the GET API
- If `analysisDone` flag is `failed` - emit failure immediately
- If neither exists - analysis is still in progress

**Leaderboard caching:**

Most voted issues and resolution stats have no TTL — they are invalidated and deleted immediately on every relevant write (vote, resolve, reopen), so the next read always triggers a fresh DB aggregation. AI leaderboard and trending tags are recalculated on a schedule by BullMQ workers and written to Redis, so reads are always served from cache between recalculation intervals.


---

## Schema

### User

| Field | Type | Notes |
|-------|------|-------|
| `name` | String | Alphabets and spaces only, max 25 characters |
| `email` | String | Unique, validated via `validator.isEmail` |
| `password` | String | Strong password enforced, bcrypt hashed on save, excluded from queries by default |
| `role` | String | `user` · `admin` · `superadmin`, defaults to `user` |
| `domain` | ObjectId | Ref to Domain, only set for `admin` role |

### Domain

| Field | Type | Notes |
|-------|------|-------|
| `name` | String | Unique, 3–25 characters |
| `description` | String | Min 8 characters |

### Issue

| Field | Type | Notes |
|-------|------|-------|
| `title` | String | 10–100 characters |
| `description` | String | Min 20 characters |
| `location` | GeoJSON Point | `coordinates` [lng, lat], `address`, `details` |
| `embedding` | [Number] | 384-dim vector generated by Xenova |
| `createdBy` | ObjectId | Ref to User |
| `status` | String | `open` · `resolved` · `reopened` |
| `votes` | Number | Total vote count |
| `isResolved` | Boolean | Set true when admin resolves |
| `resolutionHistory` | Array | `resolvedBy`, `resolvedAt`, `reopenedAt`, `resolutionComment`, `avgRatingForReopenedIssue` |
| `averageRating` | Number | 1–5, recalculated on every new rating |
| `ratingsCount` | Number | Total ratings submitted |
| `totalRating` | Number | Sum of all ratings, used to compute average |
| `currentRatingCycle` | Number | Increments each time issue is reopened |
| `reopenedCount` | Number | Total times issue was reopened |
| `imageURI` | String | Cloudinary secure URL |
| `cloudinaryPublicId` | String | Used to delete image from Cloudinary |
| `isAnalysed` | Boolean | Set true after worker completes analysis |
| `analysisResult.status` | String | `valid` · `invalid` · `duplicate` |
| `analysisResult.domain` | ObjectId | Ref to Domain assigned by Gemini |
| `analysisResult.severity` | Number | 1–5, assigned by Gemini |
| `analysisResult.tags` | [String] | 2–5 tags generated by Gemini |
| `analysisResult.summary` | String | Short summary written by Gemini |
| `analysisResult.reason` | String | Reason for validity/invalidity/duplicate decision |
| `analysisResult.duplicateIssueId` | ObjectId | Ref to existing issue if duplicate |
| `expiresAt` | Date | Set to `now` for invalid/duplicate - TTL deletes after 15 min |

### Vote

| Field | Type | Notes |
|-------|------|-------|
| `issueId` | ObjectId | Ref to Issue |
| `userId` | ObjectId | Ref to User |

Compound unique index on `issueId + userId` prevents duplicate votes.

### Rating

| Field | Type | Notes |
|-------|------|-------|
| `issueId` | ObjectId | Ref to Issue |
| `userId` | ObjectId | Ref to User |
| `rating` | Number | 1–5 |
| `ratingCycle` | Number | Tied to `currentRatingCycle` on the issue |

Compound unique index on `issueId + userId` prevents duplicate ratings per cycle.

### Blacklist

| Field | Type | Notes |
|-------|------|-------|
| `token` | String | JWT access or refresh token |
| `expiresAt` | Date | Set to token's own expiry - TTL index auto-deletes when token expires |

---

## Challenges

**1. Choosing the Right Vector Embedding Approach**

Cloud embedding APIs charge per token which becomes expensive at scale. MongoDB Atlas auto-embedding also uses a token-based pricing model. Went with Xenova running locally — no external API calls, no cost per embedding, and the `all-MiniLM-L6-v2` model produces 384-dim vectors with good semantic accuracy for short text like issue titles and descriptions.

**2. In-Memory Cosine Similarity vs Atlas Vector Search**

Initial approach loaded all nearby issues into memory and computed cosine similarity using `compute-cosine-similarity`. This works for small datasets but becomes inefficient as issues grow — all embeddings have to be fetched and compared in Node.js. Switched to Atlas Vector Search which runs the comparison inside MongoDB itself, only returning the top matches without loading everything into memory.

**3. Cursor Pagination with Simultaneous Timestamps**

Time-based cursor pagination breaks when two issues are created at the exact same millisecond — one gets skipped. Solved by using a compound cursor of `createdAt` and `_id` together. Since `_id` is always unique, ties on timestamp are broken by the ObjectId, ensuring no issue is ever skipped or duplicated across pages.

**4. Worker Scale Down Logic**

Scaling down workers is trickier than scaling up - closing a worker that is actively processing a job would cause that job to fail. Solved by only closing workers whose active job count is exactly 0, tracked per worker instance via `active`, `completed` and `failed` event listeners. Workers are also closed one by one rather than all at once, so the pool never drops below the minimum in a single interval tick.

**5. Worker Receiving Results After Cache Expiry**

If a user joins the Socket.IO room after the 15-minute result cache expires, they would wait forever with no response. Solved with an `analysisDone` flag in Redis with a 24-hour TTL. If the cache is gone but the flag exists, the server tells the user to fetch the result via the GET API instead of leaving them waiting. If the flag is `failed`, they get an immediate failure response.

---

## Setup

**Prerequisites**

- Node.js 18+
- MongoDB Atlas cluster with Vector Search index configured on the `embedding` field
- Redis Cloud instance
- Cloudinary account
- Gemini API key

**Install dependencies**

```bash
npm install
```

**Configure environment variables**

Create a `.env` file in the root with the following:

```
PORT=3000
NODE_ENV=development

MONGODB_URI=<your_mongodb_atlas_uri>

REDIS_URL=<your_redis_cloud_url>

ACCESS_SECRET_KEY=<your_access_secret>
REFRESH_SECRET_KEY=<your_refresh_secret>
ACCESS_TOKEN_EXPIRY=1d
REFRESH_TOKEN_EXPIRY=7d

ADMIN_KEY=<your_admin_key>
SUPER_ADMIN_KEY=<your_superadmin_key>

GEMINI_API_KEY=<your_gemini_api_key>

CLOUDINARY_CLOUD_NAME=<your_cloud_name>
CLOUDINARY_API_KEY=<your_api_key>
CLOUDINARY_API_SECRET=<your_api_secret>

EMAIL_ADDRESS=<your_email_for_nominatim>

ALLOWED_ORIGIN=http://localhost:3000
```

**Atlas Vector Search Index**

Create a vector search index on the `issues` collection in MongoDB Atlas with the following configuration:

```json
{
  "fields": [
    {
      "type": "vector",
      "path": "embedding",
      "numDimensions": 384,
      "similarity": "cosine"
    },
    {
      "type": "filter",
      "path": "_id"
    }
  ]
}
```

Name the index `vector_index`.

**Run the server**

```bash
npm start
```

Server starts on `http://localhost:3000`. BullBoard is available at `http://localhost:3000/admin/queues`.

---

## Future Enhancements


**1. Issues Near Me**

Geo query + map UI

**2. Notifications**

- Nearby issue alerts
- Status updates

**3. Trend Detection**

Rising issues in your city

**4. Authority Performance Score**

Rank departments by resolution time

**5. Containerisation**

Separate API and worker containers that scale independently


