import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import {createMcpHandler, getMcpAuthContext } from "agents/mcp";
import { z } from "zod";


interface Env {
	API_URL: string
}

interface Props {
	studentId: string
	token: string
}

// helper to decode jwt and extract student id
const decodeJWT = (token: string): { id: string; exp: number } | null => {
	try {
		const parts = token.split('.')
		if(parts.length !== 3) return null
		const payload = JSON.parse(atob(parts[1]))
		if(payload.exp && payload.exp < Math.floor(Date.now() / 1000)) return null
		return payload
	} catch (error) {
		return null
	}
}

// helper to call express internal endpoints
const callAPI = async (path: string, token: string, apiUrl: string) => {
	const response = await fetch(`${apiUrl}${path}`, {
		headers: {
			Authorization: `Bearer ${token}`,
			'Content-Type': 'application/json'
		}
	})
	if (!response.ok) throw new Error(`API error: ${response.status}`)
	return response.json()
}

// Define our MCP agent with tools
function createServer(env: Env) {
	const server = new McpServer({ 
		name: "AliceTutor",
		version: "1.0.0",
	});

	// get student profile
	server.registerTool(
		"get_student_profile",
		{
			title: "Get Student Profile",
			description:"Get the student profile including name, university, program, level and course of study",
		}, 
		async () => {
			const auth = getMcpAuthContext()
			const token = auth?.props?.token as string
			const studentId = auth?.props?.studentId as string
			const data = await callAPI(`/internal/students/${studentId}/profile`, token, env.API_URL)
			return {
				content: [
					{
						type: "text" as const,
						text: JSON.stringify(data)
					}
				]
			}
		}
	)

	// get weak topics
	server.registerTool(
		"get_weak_topics",
		{
			title:"Get weak topics",
			description:"Get topics where the student quiz accuracy is below 70%, ranked by urgency. Optionally filter by course.",
			inputSchema:{
				courseId: z.string().optional().describe("Optional course ID to filter by specific course")
			},
		},
		async ({ courseId }) => {
			const auth = getMcpAuthContext()
			const token = auth?.props?.token as string
			const studentId = auth?.props?.studentId as string

			const query = courseId ? `?courseId=${courseId}` : ''
			const data = await callAPI(`/internal/students/${studentId}/weak-topics${query}`, token, env.API_URL)
			return{
				content: [{
					type: "text" as const,
					text: JSON.stringify(data)
				}]
			}
		}
	)

	// get quiz history
	server.registerTool(
		"get_quiz_history",
		{
			title: "Get quiz history",
			description: "Get recent quiz results for the student showing accuracy trends over time.",
			inputSchema:{
				courseId: z.string().optional().describe("Optional course ID to filter results"),
				limit: z.number().optional().describe("Number of results to return, defaults to 10")
			}
		},
		async ({ courseId, limit }) => {
			const auth = getMcpAuthContext()
			const token = auth?.props?.token as string
			const studentId = auth?.props?.studentId as string

			const params = new URLSearchParams()
			if(courseId) params.append('courseId', courseId)
			if (limit) params.append('limit', limit.toString())
			const query = params.toString() ? `?${params.toString()}` : ''
			const data = await callAPI(`/internal/students/${studentId}/quiz-history${query}`, token, env.API_URL)
			return {
				content: [{
					type: "text" as const,
					text: JSON.stringify(data)
				}]
			}
		}
	)

	// get uploaded materials
	server.registerTool(
		"get_uploaded_materials",
		{
			title: "Get uploaded materials",
			description:"Get a list of course materials the student has uploaded",
			inputSchema:{
				courseId: z.string().optional().describe('Optional course ID to filter by course')
			}
		},
		async ({ courseId }) => {
			const auth = getMcpAuthContext()
			const token = auth?.props?.token as string
			const studentId = auth?.props?.studentId as string

			const query = courseId ? `?courseId=${courseId}` : ''
			const data = await callAPI(`/internal/students/${studentId}/materials${query}`, token, env.API_URL)
			return {
				content:[{
					type: 'text',
					text: JSON.stringify(data)
				}]
			}
		}
	)

	// get study streak
	server.registerTool(
		"get_study_streak",
		{
			title: "Get study streak",
			description: "Get the student current study streak and last active date",
		},
		async () => {
			const auth = getMcpAuthContext()
			const token = auth?.props?.token as string
			const studentId = auth?.props?.studentId as string

			const data = await callAPI(`/internal/students/${studentId}/streak`, token, env.API_URL)
			return {
				content:[{
					type: "text",
					text: JSON.stringify(data)
				}]
			}
		}
	)

	// get student courses
	server.registerTool(
		"get_student_courses",
		{
			title: "Get student courses",
			description: "Get all courses the student is enrolled in including exam dates and lecturer names"
		},
		async () => {
			const auth = getMcpAuthContext()
			const token = auth?.props?.token as string
			const studentId = auth?.props?.studentId as string

			const data = await callAPI(`/internal/students/${studentId}/courses`, token, env.API_URL)
			return{
				content:[{
					type: "text",
					text: JSON.stringify(data)
				}]
			}
		} 
	)

	return server
}

export default {
	async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
		console.log('MCP request received')
		console.log('Auth header:', request.headers.get('Authorization'))
		console.log('Method:', request.method)
		
	  // Handle CORS preflight
	  if (request.method === 'OPTIONS') {
		return new Response(null, {
		  headers: {
			'Access-Control-Allow-Origin': '*',
			'Access-Control-Allow-Methods': 'GET, POST, DELETE, OPTIONS',
			'Access-Control-Allow-Headers': 'Content-Type, Authorization, mcp-session-id, mcp-protocol-version',
		  },
		})
	  }
  
	  // Extract and verify JWT
	  const authHeader = request.headers.get('Authorization')
	  if (!authHeader || !authHeader.startsWith('Bearer ')) {
		return new Response(JSON.stringify({ error: 'Unauthorized' }), {
		  status: 401,
		  headers: { 'Content-Type': 'application/json' },
		})
	  }
  
	  const token = authHeader.replace('Bearer ', '')
	  const payload = decodeJWT(token)
  
	  if (!payload || !payload.id) {
		return new Response(JSON.stringify({ error: 'Invalid token' }), {
		  status: 401,
		  headers: { 'Content-Type': 'application/json' },
		})
	  }
  
	  // Create fresh server instance per request (required by MCP SDK 1.26.0+)
	  const server = createServer(env)
  
	  // Pass student context via authContext so getMcpAuthContext() works in tools
	  return createMcpHandler(server, {
		authContext: {
		  props: {
			studentId: payload.id,
			token,
		  }
		}
	  })(request, env, ctx)
	}
  }
