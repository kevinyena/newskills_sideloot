import { z } from 'zod';
import fs from 'node:fs';
import path from 'node:path';
import type { BaseSkill, SkillContext } from '../BaseSkill.js';
import { callBedrockConverse } from '../runtime/bedrock.js';
import { callDirectAnthropic } from '../runtime/anthropic.js';
import { renderTemplate } from '../runtime/render.js';
import { searchMobbinScreens, type MobbinScreen } from '../runtime/mobbin.js';

export const BuildSaaSInputSchema = z.object({
  businessIdea: z.string().describe("Description détaillée de l'idée de SaaS à construire."),
  projectName: z.string().describe("Nom de code ou de marque souhaité pour le projet (ex: 'SaaSify')."),
  modelId: z.string().optional().describe("ID du modèle AWS Bedrock à utiliser (ex: 'us.anthropic.claude-3-5-sonnet-20241022-v2:0')."),
  modeOuss: z.boolean().optional().describe("Active le Mode Oussama : landing page dans le style scalewithouss.com."),
});

export type BuildSaaSInput = z.infer<typeof BuildSaaSInputSchema>;

export interface SaaSGeneratedFile {
  path: string;
  content: string;
}

export interface BuildSaaSOutput {
  projectName: string;
  projectSlug: string;
  files: SaaSGeneratedFile[];
  explanation: string;
  previewUrl: string;
  mobbinQueries?: string[];
  mobbinScreens?: MobbinScreen[];
  mobbinLandingQueries?: string[];
  mobbinAppQueries?: string[];
  mobbinLandingScreens?: MobbinScreen[];
  mobbinAppScreens?: MobbinScreen[];
}

interface ProgressState {
  status: 'generating' | 'completed' | 'failed';
  step: number;
  totalSteps: number;
  statusText: string;
  files: string[];
  mobbinQueries?: string[];
  mobbinScreens?: MobbinScreen[];
  mobbinLandingQueries?: string[];
  mobbinAppQueries?: string[];
  mobbinLandingScreens?: MobbinScreen[];
  mobbinAppScreens?: MobbinScreen[];
  error?: string;
}

function updateProgress(slug: string, state: ProgressState) {
  const projectDir = path.join(process.cwd(), 'public', 'saas-builds', slug);
  fs.mkdirSync(projectDir, { recursive: true });
  fs.writeFileSync(
    path.join(projectDir, 'progress.json'),
    JSON.stringify(state, null, 2),
    'utf-8'
  );
}

async function executeLLMStep(
  modelId: string,
  system: string,
  userMessage: string,
  toolName: string,
  tools: any[]
): Promise<any> {
  let response;
  if (modelId.startsWith('direct:')) {
    const directModelId = modelId.substring(7);
    console.log(`[BuildSaaS] Step Calling direct Anthropic model: ${directModelId}`);
    response = await callDirectAnthropic({
      system,
      userMessage,
      modelId: directModelId,
      tools,
      toolChoice: { tool: { name: toolName } },
    });
  } else {
    console.log(`[BuildSaaS] Step Calling Bedrock model: ${modelId}`);
    response = await callBedrockConverse({
      system,
      userMessage,
      modelId,
      tools,
      toolChoice: { tool: { name: toolName } },
    });
  }

  const stopReason = response.stopReason || response.stop_reason;
  console.log(`[BuildSaaS] Step complete. stopReason: ${stopReason}`);
  if (stopReason === 'max_tokens' || stopReason === 'maxTokens') {
    throw new Error("La génération du code a été interrompue car le modèle a dépassé sa limite maximale de tokens. Veuillez simplifier votre demande.");
  }

  const content = response.output?.message?.content;
  if (!content || !Array.isArray(content)) {
    throw new Error('Réponse vide ou format de message invalide.');
  }

  let toolUseBlock: any = null;
  for (const block of content) {
    if (block.toolUse) {
      toolUseBlock = block.toolUse;
      break;
    }
  }

  if (!toolUseBlock) {
    throw new Error(`L'assistant n'a pas appelé l'outil '${toolName}'.`);
  }

  return toolUseBlock.input;
}

export class BuildSaaSSkill implements BaseSkill<BuildSaaSInput, BuildSaaSOutput> {
  public readonly name = 'build_saas';
  public readonly description =
    'Conçoit et génère le code source complet d\'un SaaS fonctionnel et interactif à partir d\'une idée, en utilisant AWS Bedrock ou Claude Direct et l\'API Mobbin.';
  public readonly schema = BuildSaaSInputSchema;

  public readonly displayName = 'Build SaaS (Bedrock)';
  public readonly category = 'saas';
  public readonly order = 1;
  public readonly type = 'llm' as const;
  public readonly model = 'AWS Bedrock Claude';

  async execute(input: BuildSaaSInput, _ctx?: SkillContext): Promise<BuildSaaSOutput> {
    const slug = input.projectName
      .toLowerCase()
      .trim()
      .replace(/[^a-z0-9-_]/g, '-')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '') || 'my-saas';

    const modelId = input.modelId || process.env.AWS_BEDROCK_MODEL || 'us.anthropic.claude-3-5-sonnet-20241022-v2:0';

    const projectDir = path.join(process.cwd(), 'public', 'saas-builds', slug);
    fs.mkdirSync(projectDir, { recursive: true });

    const totalSteps = 5;
    const progress: ProgressState = {
      status: 'generating',
      step: 1,
      totalSteps,
      statusText: "Étape 1/5 : Planification et conception de l'architecture...",
      files: [],
    };

    updateProgress(slug, progress);

    try {
      // --- ÉTAPE 1 : Planification & Mobbin Queries ---
      const isModeOuss = !!(input as any).modeOuss;

      // ====== OUSSAMA DESIGN SYSTEM REFERENCE ======
      const oussDesignSystem = `
=== DESIGN SYSTEM "OUSSAMA" (scalewithouss.com) ===
COULEURS :
- Background principal : #020215 (bleu-noir spatial)
- Primary/Accent : #0303ab (cobalt blue profond)
- Secondary/Highlight : #e278e7 (rose/magenta vif pour annotations, soulignements, textes handwritten)
- Text principal : #ffffff
- Text secondaire : rgba(255,255,255,0.7)
- Bordures de cartes : rgba(255,255,255,0.08) fine (1px)
- Glow/shadow : 0 0 60px rgba(3,3,171,0.3)

TYPOGRAPHIE (Google Fonts) :
- Titres / Headings : 'Space Grotesk', sans-serif (font-weight: 700-900, uppercase, letter-spacing: 2-4px)
- Body / Paragraphes : 'Outfit', sans-serif (font-weight: 300-500)
- Annotations handwritten / accents / badges décoratifs : 'Caveat' ou 'Patrick Hand', cursive (couleur #e278e7)
- Code / Tags techniques : 'JetBrains Mono', monospace

LAYOUT & MOTIFS :
- Hero section : texte centré géant en uppercase Space Grotesk, avec une ligne en couleur #e278e7 (en Caveat, légèrement inclinée -2deg à 3deg) qui sert d'annotation/accent
- Soulignement magenta (trait SVG ou border-bottom en #e278e7 sous certains mots clés)
- Dot pattern subtil en arrière-plan (radial-gradient de petits points semi-transparents)
- Cards avec fond légèrement plus clair que le background (#0a0a2a), border fine translucide, border-radius: 16-20px
- Badges/Tags : petits éléments flottants avec border 1px solid rgba(226,120,231,0.4), border-radius: 20px, texte uppercase en JetBrains Mono
- Blockquotes avec barre verticale à gauche en #e278e7
- Boutons CTA : background #0303ab, border 1px solid rgba(226,120,231,0.5), texte uppercase, letter-spacing
- Boutons secondaires : fond transparent, border 1px solid rgba(255,255,255,0.2)
- Sticky navbar minimaliste en haut avec backdrop-filter blur
- Sections de pricing avec grandes typographies et accents en rose
- Texte de témoignages en italique Caveat
- Sparkle/star decorations (✦ ◇ ☆) comme ornements visuels dans les cards
`;

      const planSystemPromptDefault = `Tu es un chef de projet tech d'élite et UI/UX designer. Tu DOIS concevoir en priorité absolue une Page d'Accueil / Homepage / Landing Page publique magnifique et immersive pour présenter le service. L'application ne doit PAS démarrer directement sur un tableau de bord (dashboard) d'administration générique ou une interface interne vide. Tu dois intégrer des fonctionnalités interactives orientées utilisateur final (par exemple : un système de réservation de coiffeur/barber, un catalogue de véhicules de prestige avec filtres et calculateur de prix de location, un menu de restaurant avec panier de commande interactif, etc.) directement accessibles depuis la page d'accueil ou via une navigation fluide.
CONTRÔLE DE LA TAILLE : L'application Single Page (SPA) doit être très compacte et ciblée pour ne pas dépasser la limite de tokens (max_tokens). Ne multiplie pas les vues ou les sections complexes (limite à : 1 Landing Page principale d'accueil et 1 ou 2 vues/modales fonctionnelles interactives). Si l'utilisateur demande des fonctionnalités secondaires comme une partie d'administration (admin panel), implémente-la sous la forme d'un simple onglet ou d'une modale contenant le strict minimum d'éléments interactifs.
Tu analyses l'idée de SaaS de l'utilisateur, conçois l'architecture de la Single Page Application (SPA), définis le concept, les fonctionnalités clés, le thème visuel, et les routes d'API backend nécessaires.
Tu DOIS également proposer des requêtes en anglais très descriptives pour rechercher des captures d'écran de designs web de classe mondiale sur l'API Mobbin :
- 1 ou 2 requêtes ciblant spécifiquement des Landing Pages / Pages d'accueil (ex: "SaaS landing page with modern dashboard preview", "payment gateway home page dark mode").
- 2 ou 3 requêtes ciblant spécifiquement l'interface interne de l'application, comme le Dashboard et les Features (ex: "SaaS analytics dashboard neon charts", "kanban board workflow editor minimal interface").`;

      const planSystemPromptOuss = `Tu es un chef de projet tech d'élite et UI/UX designer. Tu DOIS concevoir une Landing Page / Homepage publique dans le style EXACT du site scalewithouss.com d'Oussama Ammar.
${oussDesignSystem}
L'application doit démarrer par une Landing Page immersive avec ce design system. Tu dois intégrer des fonctionnalités interactives orientées utilisateur final directement accessibles depuis la page d'accueil.
CONTRÔLE DE LA TAILLE : SPA compacte (1 Landing Page + 1-2 vues/modales). Max tokens limité.
Tu analyses l'idée SaaS, conçois l'architecture, définis le concept et les fonctionnalités clés.
Pour les requêtes Mobbin : tu ne proposes PAS de requêtes pour les landing pages (elles ne sont pas nécessaires car tu suis le design system Oussama). Tu proposes uniquement 2-3 requêtes pour l'interface interne / dashboard / features de l'application.`;

      const planSystemPrompt = isModeOuss ? planSystemPromptOuss : planSystemPromptDefault;

      const planUserMessage = isModeOuss
        ? `Conçois le plan d'architecture du SaaS suivant dans le STYLE EXACT de scalewithouss.com :
Nom du projet : ${input.projectName}
Idée business : ${input.businessIdea}

Tu DOIS appeler l'outil 'save_plan' avec le nom final, tes explications (en Markdown). Pour mobbinLandingQueries, renvoie un tableau VIDE [] car le design de la landing est imposé (style Oussama). Génère uniquement des mobbinAppQueries pour le dashboard/features.`
        : `Conçois le plan d'architecture du SaaS suivant :
Nom du projet : ${input.projectName}
Idée business : ${input.businessIdea}

Tu DOIS appeler l'outil 'save_plan' avec le nom final, tes explications (en Markdown), ainsi que les requêtes spécifiques pour les Landing Pages et l'Application.`;

      const planTools = [
        {
          toolSpec: {
            name: 'save_plan',
            description: 'Enregistre le plan d\'architecture et de design du SaaS, ainsi que les requêtes de recherche de design.',
            inputSchema: {
              json: {
                type: 'object',
                properties: {
                  projectName: { type: 'string', description: 'Nom de projet final' },
                  explanation: { type: 'string', description: 'Explications de fonctionnement, choix techniques et d\'UI/UX (Markdown)' },
                  mobbinLandingQueries: {
                    type: 'array',
                    items: { type: 'string', description: 'Requête de recherche en anglais pour une page d\'accueil / landing (vide en mode Oussama)' },
                    description: 'Requêtes landing page (vide [] en mode Oussama).'
                  },
                  mobbinAppQueries: {
                    type: 'array',
                    items: { type: 'string', description: 'Requête de recherche en anglais pour le dashboard et les fonctionnalités de l\'application (ex: "SaaS dashboard with neon charts", "kanban board task editor interface")' },
                    description: 'Génère 2 ou 3 requêtes en anglais pour trouver des références de l\'application (dashboard, features).'
                  }
                },
                required: ['projectName', 'explanation', 'mobbinLandingQueries', 'mobbinAppQueries'],
              },
            },
          },
        },
      ];

      const planResult = await executeLLMStep(modelId, planSystemPrompt, planUserMessage, 'save_plan', planTools);
      const finalProjectName = planResult.projectName || input.projectName;
      const explanation = planResult.explanation;
      const mobbinLandingQueries = planResult.mobbinLandingQueries || [];
      const mobbinAppQueries = planResult.mobbinAppQueries || [];

      // Query Mobbin API for Landing Page screenshots (SKIP in Mode Oussama)
      let mobbinLandingScreens: MobbinScreen[] = [];
      if (!isModeOuss && mobbinLandingQueries.length > 0) {
        progress.statusText = "Étape 1/5 : Recherche de designs de landing page sur Mobbin...";
        progress.mobbinLandingQueries = mobbinLandingQueries;
        updateProgress(slug, progress);

        try {
          for (const query of mobbinLandingQueries) {
            const screens = await searchMobbinScreens(query, 'web', 2);
            mobbinLandingScreens = mobbinLandingScreens.concat(screens);
          }

          // Deduplicate
          const seen = new Set();
          mobbinLandingScreens = mobbinLandingScreens.filter(s => {
            const duplicate = seen.has(s.id);
            seen.add(s.id);
            return !duplicate && s.image_url;
          });

          progress.mobbinLandingScreens = mobbinLandingScreens;
          updateProgress(slug, progress);
        } catch (mobbinErr) {
          console.error("[BuildSaaS] Mobbin landing query failed, proceeding:", mobbinErr);
        }
      } else if (isModeOuss) {
        console.log('[BuildSaaS] Mode Oussama actif — skip des requêtes Mobbin landing page.');
      }

      // Query Mobbin API for App Page screenshots
      let mobbinAppScreens: MobbinScreen[] = [];
      if (mobbinAppQueries.length > 0) {
        progress.statusText = "Étape 1/5 : Recherche de designs d'application (dashboard & features) sur Mobbin...";
        progress.mobbinAppQueries = mobbinAppQueries;
        updateProgress(slug, progress);

        try {
          for (const query of mobbinAppQueries) {
            const screens = await searchMobbinScreens(query, 'web', 2);
            mobbinAppScreens = mobbinAppScreens.concat(screens);
          }

          // Deduplicate
          const seen = new Set();
          mobbinAppScreens = mobbinAppScreens.filter(s => {
            const duplicate = seen.has(s.id);
            seen.add(s.id);
            return !duplicate && s.image_url;
          });

          progress.mobbinAppScreens = mobbinAppScreens;
          updateProgress(slug, progress);
        } catch (mobbinErr) {
          console.error("[BuildSaaS] Mobbin app query failed, proceeding:", mobbinErr);
        }
      }

      // Format Mobbin context for LLM prompts
      let mobbinContext = '';
      const totalScreens = [...mobbinLandingScreens, ...mobbinAppScreens];
      if (totalScreens.length > 0) {
        mobbinContext = `\nVoici des captures d'écran de références design réelles issues d'applications web de classe mondiale trouvées sur Mobbin :\n`;
        if (mobbinLandingScreens.length > 0) {
          mobbinContext += `\n[Références Landing Page / Page d'accueil] :\n` +
            mobbinLandingScreens.map(s => `- Application : "${s.app_name}" (Capture d'écran landing page : ${s.image_url} )`).join('\n');
        }
        if (mobbinAppScreens.length > 0) {
          mobbinContext += `\n[Références Interface Interne / Dashboard & Features] :\n` +
            mobbinAppScreens.map(s => `- Application : "${s.app_name}" (Capture d'écran app : ${s.image_url} )`).join('\n');
        }
        mobbinContext += `\nInspire-toi de l'esthétique premium de ces applications (choix de couleurs modernes, contrastes élevés, structures épurées, effets de profondeur/glassmorphism, typographies équilibrées) pour que le code que tu vas générer ressemble à un produit fini professionnel de niveau international.`;
      }

      // --- ÉTAPE 2 : index.html ---
      progress.step = 2;
      progress.statusText = "Étape 2/5 : Génération du fichier index.html...";
      updateProgress(slug, progress);

      const htmlSystemPromptDefault = `Tu es un développeur Frontend d'élite. Tu DOIS toujours concevoir et générer une Landing Page / Page d'accueil publique complète, esthétique et extrêmement travaillée comme vue par défaut de l'application. Elle doit comporter une Hero section percutante, une section de présentation des fonctionnalités et les pages ou modales interactives orientées utilisateur final (comme une prise de rendez-vous de coiffeur, un système de réservation, etc.) de manière interactive sans placeholders ni tableau de bord d'administration vide. Tu écris le fichier 'index.html' (structure HTML5 sémantique propre, polices Google Fonts, icônes FontAwesome, styles importés de style.css, et scripts importés de app.js). 
INSPIRATION MOBBIN & COPYCAT : Tu dois étudier très attentivement les captures d'écran Mobbin fournies. Identifie la meilleure référence design de la liste (par exemple, un design primé comme Attio, Fresha ou Hims) et reproduis extrêmement fidèlement sa structure de mise en page, sa hiérarchie de sections, son agencement de cartes et ses flux d'interaction (faire un véritable copycat de qualité professionnelle internationale). Utilise de vraies images Unsplash ciblées et des icônes précises qui reproduisent les mêmes illustrations et graphismes que sur les visuels de référence.
CRITIQUE : Pour éviter de dépasser la limite stricte de tokens de réponse (max_tokens), ton code HTML doit être extrêmement concis, condensé et sans fioritures de balisage. Limite au maximum le nombre de sections. Ne répète jamais d'éléments semblables (maximum 2 items pour les listes ou grilles). L'ensemble de l'HTML ne doit pas dépasser 120-150 lignes. Le code doit rester 100% fonctionnel et propre.`;

      const htmlSystemPromptOuss = `Tu es un développeur Frontend d'élite. Tu génères le fichier 'index.html' dans le STYLE EXACT du site scalewithouss.com d'Oussama Ammar.
${oussDesignSystem}
STRUCTURE HTML OBLIGATOIRE :
1. <head> : importer les Google Fonts (Space Grotesk, Outfit, Caveat, Patrick Hand, JetBrains Mono), FontAwesome, style.css et app.js
2. Sticky navbar minimaliste (logo + 3-4 liens + bouton CTA primary en #0303ab avec bordure rose)
3. Hero section : texte centré géant en uppercase Space Grotesk (blanc), une ligne accent en Caveat couleur #e278e7 (légèrement inclinée), sous-titre en Outfit, 2 boutons (primary cobalt + secondary outlined)
4. Section quote/blockquote avec barre verticale rose #e278e7 à gauche, texte en italique
5. Section features : heading bold uppercase + cards avec fond #0a0a2a, border fine translucide, décorations sparkle (✦ ◇), sous-titres en Caveat rose
6. Section pricing ou CTA finale avec boutons d'action
7. Footer minimaliste
CRITIQUE : HTML ultra-concis (max 120-150 lignes). Pas de placeholders. Code 100% complet. Adapte le contenu textuel au SaaS demandé mais garde la structure visuelle Oussama.`;

      const htmlSystemPrompt = isModeOuss ? htmlSystemPromptOuss : htmlSystemPromptDefault;
      const htmlUserMessage = `Génère le fichier 'index.html' complet pour le SaaS '${finalProjectName}' en te basant sur le plan :
${explanation}
${mobbinContext}

Tu DOIS appeler l'outil 'write_file_content' pour enregistrer le fichier.`;

      const fileTools = [
        {
          toolSpec: {
            name: 'write_file_content',
            description: 'Enregistre le contenu complet du fichier généré.',
            inputSchema: {
              json: {
                type: 'object',
                properties: {
                  content: { type: 'string', description: 'Contenu complet du fichier' },
                },
                required: ['content'],
              },
            },
          },
        },
      ];

      const htmlResult = await executeLLMStep(modelId, htmlSystemPrompt, htmlUserMessage, 'write_file_content', fileTools);
      const htmlContent = htmlResult.content;
      fs.writeFileSync(path.join(projectDir, 'index.html'), htmlContent, 'utf-8');
      progress.files.push('index.html');
      updateProgress(slug, progress);

      // --- ÉTAPE 3 : style.css ---
      progress.step = 3;
      progress.statusText = "Étape 3/5 : Génération du fichier style.css...";
      updateProgress(slug, progress);

      const cssSystemPromptDefault = `Tu es un UI/UX designer et développeur CSS d'élite. Tu écris le fichier 'style.css' avec des variables CSS, un design moderne/sombre ou premium adapté au service, des animations fluides (effets au survol, transitions douces), du glassmorphism et une charte graphique d'exception. Concentre-toi tout particulièrement sur la mise en page de la Landing Page (sections Hero, cartes de services interactives, boutons d'appel à l'action avec micro-animations, formulaires de réservation stylisés).
INSPIRATION MOBBIN & COPYCAT : Ton style doit reproduire à la perfection l'esthétique des meilleures captures d'écran de référence Mobbin (palettes de couleurs harmonieuses, contrastes précis, bordures fines translucides, ombres portées subtiles, espacements et rembourrages aérés, arrondis modernes, animations interactives fluides et micro-transitions). Fais un véritable travail de copycat du rendu visuel de ces designs de classe mondiale afin que le résultat final ne ressemble pas à un site codé rapidement mais à une production de studio premium internationale.
CRITIQUE : Pour éviter de dépasser la limite stricte de tokens de réponse (max_tokens), ton CSS doit être ultra-compact et synthétique. Écris un style global avec des classes utilitaires réutilisables. Ne crée pas de styles spécifiques et détaillés pour chaque composant ou section ; à la place, utilise des règles de mise en page CSS simples (Grid/Flex) partagées. Évite toute répétition et tout commentaire. Le fichier complet de style ne doit pas dépasser 130-150 lignes. Pas de placeholders, le code doit être 100% complet et propre.`;

      const cssSystemPromptOuss = `Tu es un UI/UX designer et développeur CSS d'élite. Tu écris le fichier 'style.css' pour reproduire le STYLE EXACT du site scalewithouss.com.
${oussDesignSystem}
VARIABLES CSS OBLIGATOIRES :
:root {
  --bg: #020215;
  --bg-card: #0a0a2a;
  --primary: #0303ab;
  --accent: #e278e7;
  --text: #ffffff;
  --text-muted: rgba(255,255,255,0.7);
  --border: rgba(255,255,255,0.08);
  --glow: 0 0 60px rgba(3,3,171,0.3);
  --radius: 16px;
}
STYLES OBLIGATOIRES :
- body : background var(--bg), font-family 'Outfit', color var(--text)
- Background dot pattern : radial-gradient(circle, rgba(255,255,255,0.03) 1px, transparent 1px) avec background-size: 30px 30px
- Headings (h1,h2,h3) : font-family 'Space Grotesk', uppercase, letter-spacing 2-4px, font-weight 700-900
- .handwritten / .accent-text : font-family 'Caveat' ou 'Patrick Hand', color var(--accent), transform rotate(-2deg)
- .card : background var(--bg-card), border 1px solid var(--border), border-radius var(--radius), box-shadow var(--glow)
- .badge / .tag : border 1px solid rgba(226,120,231,0.4), border-radius 20px, font-family 'JetBrains Mono', uppercase, font-size 11px, letter-spacing 2px
- .btn-primary : background var(--primary), border 1px solid rgba(226,120,231,0.5), uppercase, letter-spacing 2px
- .btn-secondary : background transparent, border 1px solid rgba(255,255,255,0.2)
- blockquote : border-left 3px solid var(--accent), padding-left 20px, font-style italic
- navbar : position fixed, backdrop-filter blur(20px), background rgba(2,2,21,0.8)
- Hover effects : transform translateY(-2px), box-shadow intensifié
- Smooth transitions : transition all 0.3s ease
CRITIQUE : CSS ultra-compact (max 130-150 lignes). Pas de commentaires. Code 100% complet.`;

      const cssSystemPrompt = isModeOuss ? cssSystemPromptOuss : cssSystemPromptDefault;
      const cssUserMessage = `Génère le fichier 'style.css' complet pour le SaaS '${finalProjectName}'.
Plan de design :
${explanation}
${mobbinContext}

Fichier index.html pour référence :
\`\`\`html
${htmlContent}
\`\`\`

Tu DOIS appeler l'outil 'write_file_content' pour enregistrer le fichier.`;

      const cssResult = await executeLLMStep(modelId, cssSystemPrompt, cssUserMessage, 'write_file_content', fileTools);
      const cssContent = cssResult.content;
      fs.writeFileSync(path.join(projectDir, 'style.css'), cssContent, 'utf-8');
      progress.files.push('style.css');
      updateProgress(slug, progress);

      // --- ÉTAPE 4 : app.js ---
      progress.step = 4;
      progress.statusText = "Étape 4/5 : Génération du fichier app.js...";
      updateProgress(slug, progress);

      const jsSystemPrompt = `Tu es un développeur JavaScript Frontend d'élite. Tu écris le script 'app.js' interactif qui gère le DOM de index.html et fait des appels fetch vers l'API backend (toutes les requêtes relatives doivent commencer par 'api/', ex: fetch('api/items')). Pas de placeholders, le code doit être 100% complet.
CRITIQUE : Pour éviter de dépasser la limite de tokens (max_tokens), écris du JS extrêmement court, sans commentaires ni fonctions verbeuses. Utilise des flèches directionnelles, écris de façon condensée et réutilise les fonctions. Le fichier JS complet ne doit pas dépasser 150-180 lignes.`;
      const jsUserMessage = `Génère le fichier 'app.js' complet pour le SaaS '${finalProjectName}'.
Plan technique :
${explanation}

Fichier index.html :
\`\`\`html
${htmlContent}
\`\`\`

Fichier style.css :
\`\`\`css
${cssContent}
\`\`\`

Tu DOIS appeler l'outil 'write_file_content' pour enregistrer le fichier.`;

      const jsResult = await executeLLMStep(modelId, jsSystemPrompt, jsUserMessage, 'write_file_content', fileTools);
      const jsContent = jsResult.content;
      fs.writeFileSync(path.join(projectDir, 'app.js'), jsContent, 'utf-8');
      progress.files.push('app.js');
      updateProgress(slug, progress);

      // --- ÉTAPE 5 : api.js ---
      progress.step = 5;
      progress.statusText = "Étape 5/5 : Génération du fichier api.js...";
      updateProgress(slug, progress);

      const apiSystemPrompt = `Tu es un développeur Backend Node.js d'élite. Tu écris le script backend 'api.js' (ESM module) qui exporte par défaut une fonction handler de type Express : \`export default function handler(req, res)\`. Ce handler gère un état en mémoire et répond aux requêtes fetch de app.js. Le corps de la requête JSON (req.body) est pré-parsé par le serveur principal. Pas de placeholders, le code doit être 100% complet. Écris du code compact, propre, sans commentaires inutiles.`;
      const apiUserMessage = `Génère le fichier 'api.js' complet pour le SaaS '${finalProjectName}'.
Plan technique :
${explanation}

Fichier app.js (qui appelle ton API) :
\`\`\`javascript
${jsContent}
\`\`\`

Fichier index.html pour référence :
\`\`\`html
${htmlContent}
\`\`\`

Tu DOIS appeler l'outil 'write_file_content' pour enregistrer le fichier.`;

      const apiResult = await executeLLMStep(modelId, apiSystemPrompt, apiUserMessage, 'write_file_content', fileTools);
      const apiContent = apiResult.content;
      fs.writeFileSync(path.join(projectDir, 'api.js'), apiContent, 'utf-8');
      progress.files.push('api.js');

      // Complete!
      progress.status = 'completed';
      progress.statusText = "Génération complétée avec succès !";
      updateProgress(slug, progress);

      const previewUrl = `/saas-builds/${slug}/index.html`;

      return {
        projectName: finalProjectName,
        projectSlug: slug,
        files: [
          { path: 'index.html', content: htmlContent },
          { path: 'style.css', content: cssContent },
          { path: 'app.js', content: jsContent },
          { path: 'api.js', content: apiContent },
        ],
        explanation,
        previewUrl,
        mobbinLandingQueries,
        mobbinAppQueries,
        mobbinLandingScreens,
        mobbinAppScreens,
      };
    } catch (err) {
      progress.status = 'failed';
      progress.statusText = `Erreur : ${(err as Error).message}`;
      progress.error = (err as Error).message;
      updateProgress(slug, progress);
      throw err;
    }
  }
}
