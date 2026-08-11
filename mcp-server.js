#!/usr/bin/env node
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const axios = require('axios');
const dotenv = require('dotenv');
const { format, parse, parseISO, isValid, addDays, subDays, startOfDay, endOfDay, startOfWeek, endOfWeek, startOfMonth, endOfMonth, startOfYear, isAfter, isBefore } = require('date-fns');
// Load environment variables from .env file
dotenv.config();

// Import orders helper (Node.js module caching ensures singleton behavior)
const ordersHelper = require('./helpers/OrdersHelper');

// Magento 2 API Configuration
const MAGENTO_BASE_URL = process.env.MAGENTO_BASE_URL || 'https://your-magento-store.com/rest/V1';
const MAGENTO_API_TOKEN = process.env.MAGENTO_API_TOKEN;

// Validate environment variables
if (!MAGENTO_API_TOKEN) {
  console.error('ERROR: MAGENTO_API_TOKEN environment variable is required');
  process.exit(1);
}

// Date parsing utilities
function parseDateExpression(dateExpression) {
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth();
  const currentDay = now.getDate();
  
  // Normalize the date expression
  const normalizedExpression = dateExpression.toLowerCase().trim();
  
  // Handle relative date expressions
  switch (normalizedExpression) {
    case 'today':
      return {
        startDate: startOfDay(now),
        endDate: endOfDay(now),
        description: 'Today'
      };
    case 'yesterday':
      const yesterday = subDays(now, 1);
      return {
        startDate: startOfDay(yesterday),
        endDate: endOfDay(yesterday),
        description: 'Yesterday'
      };
    case 'this week':
      return {
        startDate: startOfWeek(now, { weekStartsOn: 1 }), // Week starts on Monday
        endDate: endOfDay(now),
        description: 'This week'
      };
    case 'last week':
      const lastWeekStart = subDays(startOfWeek(now, { weekStartsOn: 1 }), 7);
      const lastWeekEnd = subDays(endOfWeek(now, { weekStartsOn: 1 }), 7);
      return {
        startDate: lastWeekStart,
        endDate: lastWeekEnd,
        description: 'Last week'
      };
    case 'this month':
      return {
        startDate: startOfMonth(now),
        endDate: endOfDay(now),
        description: 'This month'
      };
    case 'last month':
      const lastMonth = new Date(currentYear, currentMonth - 1, 1);
      return {
        startDate: startOfMonth(lastMonth),
        endDate: endOfMonth(lastMonth),
        description: 'Last month'
      };
    case 'ytd':
    case 'this ytd':
    case 'this year to date':
    case 'year to date':
      return {
        startDate: startOfYear(now),
        endDate: endOfDay(now),
        description: 'Year to date'
      };
    case 'this year':
    case 'current year':
      return {
        startDate: startOfYear(now),
        endDate: endOfYear(now),
        description: `This year (${currentYear})`
      };
    case 'last year':
    case 'previous year':
      const lastYear = new Date(currentYear - 1, 0, 1);
      return {
        startDate: startOfYear(lastYear),
        endDate: endOfYear(lastYear),
        description: `Last year (${currentYear - 1})`
      };
    default:
      // Try to parse as ISO date or other common formats
      try {
        // Check if it's a single date (not a range)
        const parsedDate = parseISO(normalizedExpression);
        if (isValid(parsedDate)) {
          return {
            startDate: startOfDay(parsedDate),
            endDate: endOfDay(parsedDate),
            description: format(parsedDate, 'yyyy-MM-dd')
          };
        }
        
        // Check if it's a date range in format "YYYY-MM-DD to YYYY-MM-DD"
        const rangeParts = normalizedExpression.split(' to ');
        if (rangeParts.length === 2) {
          const startDate = parseISO(rangeParts[0]);
          const endDate = parseISO(rangeParts[1]);
          
          if (isValid(startDate) && isValid(endDate)) {
            return {
              startDate: startOfDay(startDate),
              endDate: endOfDay(endDate),
              description: `${format(startDate, 'yyyy-MM-dd')} to ${format(endDate, 'yyyy-MM-dd')}`
            };
          }
        }
        
        // If we can't parse it, throw an error
        throw new Error(`Unable to parse date expression: ${dateExpression}`);
      } catch (error) {
        throw new Error(`Invalid date expression: ${dateExpression}. ${error.message}`);
      }
  }
}

// Helper function to get the end of a year
function endOfYear(date) {
  return new Date(date.getFullYear(), 11, 31, 23, 59, 59, 999);
}

// Helper function to format a date for Magento API
function formatDateForMagento(date) {
  return format(date, "yyyy-MM-dd HH:mm:ss");
}

// Helper function to build date range filter for Magento API
function buildDateRangeFilter(field, startDate, endDate) {
  const formattedStartDate = formatDateForMagento(startDate);
  const formattedEndDate = formatDateForMagento(endDate);
  
  return [
    `searchCriteria[filter_groups][0][filters][0][field]=${field}`,
    `searchCriteria[filter_groups][0][filters][0][value]=${encodeURIComponent(formattedStartDate)}`,
    `searchCriteria[filter_groups][0][filters][0][condition_type]=gteq`,
    `searchCriteria[filter_groups][1][filters][0][field]=${field}`,
    `searchCriteria[filter_groups][1][filters][0][value]=${encodeURIComponent(formattedEndDate)}`,
    `searchCriteria[filter_groups][1][filters][0][condition_type]=lteq`
  ].join('&');
}

// Helper function to normalize country input
function normalizeCountry(country) {
  // Normalize the country input (handle both country codes and names)
  const countryInput = country.trim().toLowerCase();
  
  // Map of common country names to ISO country codes
  const countryMap = {
    // Common variations for The Netherlands
    'netherlands': 'NL',
    'the netherlands': 'NL',
    'holland': 'NL',
    'nl': 'NL',
    
    // Common variations for United States
    'united states': 'US',
    'usa': 'US',
    'us': 'US',
    'america': 'US',
    
    // Common variations for United Kingdom
    'united kingdom': 'GB',
    'uk': 'GB',
    'great britain': 'GB',
    'gb': 'GB',
    'england': 'GB',
    
    // Add more countries as needed
    'canada': 'CA',
    'ca': 'CA',
    
    'australia': 'AU',
    'au': 'AU',
    
    'germany': 'DE',
    'de': 'DE',
    
    'france': 'FR',
    'fr': 'FR',
    
    'italy': 'IT',
    'it': 'IT',
    
    'spain': 'ES',
    'es': 'ES',
    
    'belgium': 'BE',
    'be': 'BE',
    
    'sweden': 'SE',
    'se': 'SE',
    
    'norway': 'NO',
    'no': 'NO',
    
    'denmark': 'DK',
    'dk': 'DK',
    
    'finland': 'FI',
    'fi': 'FI',
    
    'ireland': 'IE',
    'ie': 'IE',
    
    'switzerland': 'CH',
    'ch': 'CH',
    
    'austria': 'AT',
    'at': 'AT',
    
    'portugal': 'PT',
    'pt': 'PT',
    
    'greece': 'GR',
    'gr': 'GR',
    
    'poland': 'PL',
    'pl': 'PL',
    
    'japan': 'JP',
    'jp': 'JP',
    
    'china': 'CN',
    'cn': 'CN',
    
    'india': 'IN',
    'in': 'IN',
    
    'brazil': 'BR',
    'br': 'BR',
    
    'mexico': 'MX',
    'mx': 'MX',
    
    'south africa': 'ZA',
    'za': 'ZA'
  };
  
  // Check if the input is in our map
  if (countryMap[countryInput]) {
    return [countryMap[countryInput]];
  }
  
  // If it's not in our map, assume it's a country code or name and return as is
  // For a more robust solution, we would validate against a complete list of country codes
  return [countryInput.toUpperCase()];
}

// Helper function to search categories by name and return category IDs
async function searchCategoriesByName(categoryName) {
  try {
    // Build search criteria to find categories by name using LIKE condition
    const searchCriteria = `searchCriteria[filter_groups][0][filters][0][field]=name&` +
                          `searchCriteria[filter_groups][0][filters][0][value]=%25${encodeURIComponent(categoryName)}%25&` +
                          `searchCriteria[filter_groups][0][filters][0][condition_type]=like&` +
                          `searchCriteria[pageSize]=100`;
    
    // Fetch all matching categories using the helper function
    const allCategories = await fetchAllPages('/categories/list', searchCriteria);
    
    // Extract category IDs from the results
    const categoryIds = [];
    if (allCategories && Array.isArray(allCategories)) {
      allCategories.forEach(category => {
        if (category.id) {
          categoryIds.push(category.id);
        }
      });
    }
    
    return categoryIds;
  } catch (error) {
    console.error('Error searching categories by name:', error.message);
    // Return empty array on error so the calling code can handle it gracefully
    return [];
  }
}

// Helper function to fetch all pages for a given search criteria
async function fetchAllPages(endpoint, baseSearchCriteria) {
  const pageSize = 100; // Or make this configurable if needed
  let currentPage = 1;
  let allItems = [];
  let totalCount = 0;
  
  do {
    // Build search criteria for the current page, ensuring baseSearchCriteria doesn't already have pagination
    let currentPageSearchCriteria = baseSearchCriteria;
    if (!currentPageSearchCriteria.includes('searchCriteria[pageSize]')) {
      currentPageSearchCriteria += `&searchCriteria[pageSize]=${pageSize}`;
    }
    if (!currentPageSearchCriteria.includes('searchCriteria[currentPage]')) {
      currentPageSearchCriteria += `&searchCriteria[currentPage]=${currentPage}`;
    } else {
      // If currentPage is already there, replace it (less common case)
      currentPageSearchCriteria = currentPageSearchCriteria.replace(/searchCriteria\[currentPage\]=\d+/, `searchCriteria[currentPage]=${currentPage}`);
    }

    // Make the API call for the current page
    const responseData = await callMagentoApi(`${endpoint}?${currentPageSearchCriteria}`);
    
    if (responseData.items && Array.isArray(responseData.items)) {
      allItems = allItems.concat(responseData.items);
    }
    
    // Update total count (only needs to be set once)
    if (currentPage === 1) {
      totalCount = responseData.total_count || 0;
    }
    
    // Check if we need to fetch more pages
    if (totalCount <= allItems.length || !responseData.items || responseData.items.length < pageSize) {
      break; // Exit loop if all items are fetched or last page had less than pageSize items
    }
    
    currentPage++;
    
  } while (true); // Loop continues until break
  
  return allItems; // Return the aggregated list of items
}

// Create an MCP server
const server = new McpServer({
  name: "magento-mcp-server",
  version: "1.0.0"
});

// Helper function to make authenticated requests to Magento 2 API
async function callMagentoApi(endpoint, method = 'GET', data = null) {
  try {
    const url = `${MAGENTO_BASE_URL}${endpoint}`;
    const headers = {
      'Authorization': `Bearer ${MAGENTO_API_TOKEN}`,
      'Content-Type': 'application/json'
    };
    
    const config = {
      method,
      url,
      headers,
      data: data ? JSON.stringify(data) : undefined,
      // Bypass SSL certificate verification for development
      httpsAgent: new (require('https').Agent)({
        rejectUnauthorized: false
      })
    };
    
    const response = await axios(config);
    return response.data;
  } catch (error) {
    console.error('Magento API Error:', error.response?.data || error.message);
    throw error;
  }
}

// Format product data for better readability
function formatProduct(product) {
  if (!product) return "Product not found";
  
  // Extract custom attributes into a more readable format
  const customAttributes = {};
  if (product.custom_attributes && Array.isArray(product.custom_attributes)) {
    product.custom_attributes.forEach(attr => {
      customAttributes[attr.attribute_code] = attr.value;
    });
  }
  
  return {
    id: product.id,
    sku: product.sku,
    name: product.name,
    price: product.price,
    status: product.status,
    visibility: product.visibility,
    type_id: product.type_id,
    created_at: product.created_at,
    updated_at: product.updated_at,
    extension_attributes: product.extension_attributes,
    custom_attributes: customAttributes
  };
}

// Format search results for better readability
function formatSearchResults(results) {
  if (!results || !results.items || !Array.isArray(results.items)) {
    return "No products found";
  }
  
  return {
    total_count: results.total_count,
    items: results.items.map(item => ({
      id: item.id,
      sku: item.sku,
      name: item.name,
      price: item.price,
      status: item.status,
      type_id: item.type_id
    }))
  };
}


// Tool: Get product by SKU
server.tool(
  "get_product_by_sku",
  "Get detailed information about a product by its SKU",
  {
    sku: z.string().describe("The SKU (Stock Keeping Unit) of the product")
  },
  async ({ sku }) => {
    try {
      const productData = await callMagentoApi(`/products/${sku}`);
      const formattedProduct = formatProduct(productData);
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(formattedProduct, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching product: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Search products by name (simple search)
server.tool(
  "search_products_by_name",
  "Search for products by name only. This is a simple search tool that performs a LIKE search on the product name field. For more advanced searches (by SKU, price, status, category, multiple fields, or with sorting), use 'advanced_product_search' instead.",
  {
    query: z.string().describe("Search query to match against product names (partial matches supported via LIKE search)"),
    page_size: z.number().optional().describe("Number of results per page (default: 10)"),
    current_page: z.number().optional().describe("Page number (default: 1)")
  },
  async ({ query, page_size = 10, current_page = 1 }) => {
    try {
      // Build search criteria for a simple name search
      const searchCriteria = `searchCriteria[filter_groups][0][filters][0][field]=name&` +
                            `searchCriteria[filter_groups][0][filters][0][value]=%25${encodeURIComponent(query)}%25&` +
                            `searchCriteria[filter_groups][0][filters][0][condition_type]=like&` +
                            `searchCriteria[pageSize]=${page_size}&` +
                            `searchCriteria[currentPage]=${current_page}`;
      
      const productData = await callMagentoApi(`/products?${searchCriteria}`);
      const formattedResults = formatSearchResults(productData);
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(formattedResults, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error searching products: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get product categories
server.tool(
  "get_product_categories",
  "Get categories for a specific product by SKU",
  {
    sku: z.string().describe("The SKU (Stock Keeping Unit) of the product")
  },
  async ({ sku }) => {
    try {
      // First get the product to find its category IDs
      const productData = await callMagentoApi(`/products/${sku}`);
      
      // Find category IDs in custom attributes
      const categoryAttribute = productData.custom_attributes?.find(
        attr => attr.attribute_code === 'category_ids'
      );
      
      if (!categoryAttribute || !categoryAttribute.value) {
        return {
          content: [
            {
              type: "text",
              text: `No categories found for product with SKU: ${sku}`
            }
          ]
        };
      }
      
      // Parse category IDs (they might be in string format)
      let categoryIds = categoryAttribute.value;
      if (typeof categoryIds === 'string') {
        try {
          categoryIds = JSON.parse(categoryIds);
        } catch (e) {
          // If it's not valid JSON, split by comma
          categoryIds = categoryIds.split(',').map(id => id.trim());
        }
      }
      
      if (!Array.isArray(categoryIds)) {
        categoryIds = [categoryIds];
      }
      
      // Get category details for each ID
      const categoryPromises = categoryIds.map(id => 
        callMagentoApi(`/categories/${id}`)
          .catch(err => ({ id, error: err.message }))
      );
      
      const categories = await Promise.all(categoryPromises);
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(categories, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching product categories: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get related products
server.tool(
  "get_related_products",
  "Get products related to a specific product by SKU",
  {
    sku: z.string().describe("The SKU (Stock Keeping Unit) of the product")
  },
  async ({ sku }) => {
    try {
      const relatedProducts = await callMagentoApi(`/products/${sku}/links/related`);
      
      if (!relatedProducts || relatedProducts.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No related products found for SKU: ${sku}`
            }
          ]
        };
      }
      
      // Get full details for each related product
      const productPromises = relatedProducts.map(related => 
        callMagentoApi(`/products/${related.linked_product_sku}`)
          .then(product => formatProduct(product))
          .catch(err => ({ sku: related.linked_product_sku, error: err.message }))
      );
      
      const products = await Promise.all(productPromises);
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(products, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching related products: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get product stock information
server.tool(
  "get_product_stock",
  "Get stock information for a product by SKU",
  {
    sku: z.string().describe("The SKU (Stock Keeping Unit) of the product")
  },
  async ({ sku }) => {
    try {
      const stockData = await callMagentoApi(`/stockItems/${sku}`);
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(stockData, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching stock information: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get product attributes
server.tool(
  "get_product_attributes",
  "Get all attributes for a product by SKU",
  {
    sku: z.string().describe("The SKU (Stock Keeping Unit) of the product")
  },
  async ({ sku }) => {
    try {
      const productData = await callMagentoApi(`/products/${sku}`);
      
      // Extract and format attributes
      const attributes = {
        base_attributes: {
          id: productData.id,
          sku: productData.sku,
          name: productData.name,
          price: productData.price,
          status: productData.status,
          visibility: productData.visibility,
          type_id: productData.type_id
        },
        custom_attributes: {}
      };
      
      if (productData.custom_attributes && Array.isArray(productData.custom_attributes)) {
        productData.custom_attributes.forEach(attr => {
          attributes.custom_attributes[attr.attribute_code] = attr.value;
        });
      }
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(attributes, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching product attributes: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get product by ID
server.tool(
  "get_product_by_id",
  "Get detailed information about a product by its ID",
  {
    id: z.number().describe("The ID of the product")
  },
  async ({ id }) => {
    try {
      // First we need to search for the product by ID to get its SKU
      const searchCriteria = `searchCriteria[filter_groups][0][filters][0][field]=entity_id&` +
                            `searchCriteria[filter_groups][0][filters][0][value]=${id}&` +
                            `searchCriteria[filter_groups][0][filters][0][condition_type]=eq`;
      
      const searchResults = await callMagentoApi(`/products?${searchCriteria}`);
      
      if (!searchResults.items || searchResults.items.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No product found with ID: ${id}`
            }
          ]
        };
      }
      
      // Get the SKU from the search results
      const sku = searchResults.items[0].sku;
      
      // Now get the full product details using the SKU
      const productData = await callMagentoApi(`/products/${sku}`);
      const formattedProduct = formatProduct(productData);
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(formattedProduct, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching product: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Advanced product search
server.tool(
  "advanced_product_search",
  "Search for products with advanced filtering options. Use this for searches by SKU, price, status, category, or when you need sorting. For simple name-only searches, consider using 'search_products_by_name' instead. When filtering by category, use field 'category' and provide category name(s) as an array or comma-separated string. The MCP will automatically convert category names to category IDs internally.",
  {
    field: z.string().describe("Field to search on (e.g., name, sku, price, status, category). Use 'category' to filter by category name - it will be automatically converted to 'category_id'."),
    value: z.union([z.string(), z.array(z.string())]).describe("Value to search for. CRITICAL: When the user mentions multiple categories (e.g., 'tops or bottoms', 'shirts and pants', 'tops, bottoms'), you MUST extract ALL mentioned categories and provide them as an array. Examples: User says 'tops or bottoms' → send ['tops', 'bottoms']. User says 'shirts and pants' → send ['shirts', 'pants']. User says 'tops, bottoms, dresses' → send ['tops', 'bottoms', 'dresses']. For a single category, you can use a string like 'tops'. When multiple categories are mentioned (even with 'or' or 'and'), always use array format with ALL categories: ['category1', 'category2']. Partial matches are supported."),
    condition_type: z.string().optional().describe("Condition type (eq, like, gt, lt, in, etc.). Default: eq. For category searches, 'in' is automatically used when multiple category IDs are found."),
    page_size: z.number().optional().describe("Number of results per page (default: 10)"),
    current_page: z.number().optional().describe("Page number (default: 1)"),
    sort_field: z.string().optional().describe("Field to sort by (default: entity_id)"),
    sort_direction: z.string().optional().describe("Sort direction (ASC or DESC, default: DESC)")
  },
  async ({ field, value, condition_type = 'eq', page_size = 10, current_page = 1, sort_field = 'entity_id', sort_direction = 'DESC' }) => {
    try {
      let actualField = field;
      let actualValue = value;
      let actualConditionType = condition_type;
      
      // Handle category filtering: convert category names to category IDs
      if (field === 'category' || field === 'category_id') {
        // If field is "category", resolve category name(s) to ID(s)
        if (field === 'category') {
          // Normalize value to array of category names
          let categoryNames = [];
          if (Array.isArray(value)) {
            categoryNames = value;
          } else if (typeof value === 'string') {
            // Handle comma-separated string or single value
            categoryNames = value.split(',').map(name => name.trim()).filter(name => name.length > 0);
          }
          
          if (categoryNames.length === 0) {
            return {
              content: [
                {
                  type: "text",
                  text: `No category names provided. Please provide at least one category name.`
                }
              ],
              isError: true
            };
          }
          
          // Search for each category name and collect all matching IDs
          const allCategoryIds = new Set(); // Use Set to avoid duplicates
          const categorySearchPromises = categoryNames.map(name => searchCategoriesByName(name));
          const categoryIdArrays = await Promise.all(categorySearchPromises);
          
          // Combine all category IDs
          categoryIdArrays.forEach(ids => {
            ids.forEach(id => allCategoryIds.add(id));
          });
          
          const categoryIds = Array.from(allCategoryIds);
          
          if (categoryIds.length === 0) {
            return {
              content: [
                {
                  type: "text",
                  text: `No categories found matching the names: ${categoryNames.join(', ')}. Please check the category names and try again.`
                }
              ],
              isError: true
            };
          }
          
          // Convert to category_id field and use appropriate condition type
          actualField = 'category_id';
          actualValue = categoryIds.join(','); // Use comma-separated for "in" condition
          actualConditionType = categoryIds.length > 1 ? 'in' : 'eq';
        }
        // If field is already "category_id", use it as-is (assuming value is already an ID)
      }
      
      // Build search criteria
      const searchCriteria = `searchCriteria[filter_groups][0][filters][0][field]=${encodeURIComponent(actualField)}&` +
                            `searchCriteria[filter_groups][0][filters][0][value]=${encodeURIComponent(actualValue)}&` +
                            `searchCriteria[filter_groups][0][filters][0][condition_type]=${encodeURIComponent(actualConditionType)}&` +
                            `searchCriteria[pageSize]=${page_size}&` +
                            `searchCriteria[currentPage]=${current_page}&` +
                            `searchCriteria[sortOrders][0][field]=${encodeURIComponent(sort_field)}&` +
                            `searchCriteria[sortOrders][0][direction]=${encodeURIComponent(sort_direction)}`;
      
      const productData = await callMagentoApi(`/products?${searchCriteria}`);
      const formattedResults = formatSearchResults(productData);
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(formattedResults, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error performing advanced search: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Update product attribute
server.tool(
  "update_product_attribute",
  "Update a specific attribute of a product by SKU",
  {
    sku: z.string().describe("The SKU (Stock Keeping Unit) of the product"),
    attribute_code: z.string().describe("The code of the attribute to update (e.g., name, price, description, status, etc.)"),
    value: z.any().describe("The new value for the attribute")
  },
  async ({ sku, attribute_code, value }) => {
    try {
      // First, check if the product exists
      const productData = await callMagentoApi(`/products/${sku}`).catch(() => null);
      
      if (!productData) {
        return {
          content: [
            {
              type: "text",
              text: `Product with SKU '${sku}' not found`
            }
          ],
          isError: true
        };
      }
      
      // Prepare the update data with the correct structure
      // Magento 2 API requires a "product" wrapper object
      let updateData = {
        product: {}
      };
      
      // Determine if this is a standard attribute or custom attribute
      const isCustomAttribute = productData.custom_attributes && 
                               productData.custom_attributes.some(attr => attr.attribute_code === attribute_code);
      
      if (isCustomAttribute) {
        // For custom attributes, we need to use the custom_attributes array
        updateData.product.custom_attributes = [
          {
            attribute_code,
            value
          }
        ];
      } else {
        // For standard attributes, we set them directly on the product object
        updateData.product[attribute_code] = value;
      }
      
      // Make the API call to update the product
      const result = await callMagentoApi(`/products/${sku}`, 'PUT', updateData);
      
      return {
        content: [
          {
            type: "text",
            text: `Successfully updated '${attribute_code}' for product with SKU '${sku}'. Updated product: ${JSON.stringify(formatProduct(result), null, 2)}`
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error updating product attribute: ${error.response?.data?.message || error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get revenue
server.tool(
  "get_revenue",
  "Get the total revenue for a given date range",
  {
    date_range: z.string().describe("Date range expression. PREFER relative expressions: 'this year' (current year), 'last year' (previous year), 'YTD' (year to date), 'this month', 'last month', 'today', 'yesterday', 'last week'. Only use specific date ranges like '2024-01-01 to 2024-12-31' if relative expressions don't work. IMPORTANT: Use 'this year' for current year and 'last year' for previous year - do NOT hardcode years."),
    status: z.string().optional().describe("Filter by order status (e.g., 'processing', 'complete', 'pending')"),
    include_tax: z.boolean().optional().describe("Whether to include tax in the revenue calculation (default: true)")
  },
  async ({ date_range, status, include_tax = true }) => {
    try {
      // Log the received date_range parameter
      console.error(`[MCP get_revenue] Received date_range parameter: "${date_range}"`);
      
      // Parse the date range expression
      const dateRange = parseDateExpression(date_range);
      
      console.error(`[MCP get_revenue] Parsed date range:`, {
        description: dateRange.description,
        startDate: format(dateRange.startDate, 'yyyy-MM-dd'),
        endDate: format(dateRange.endDate, 'yyyy-MM-dd')
      });
      
      // Build the search criteria for the date range
      let searchCriteria = buildDateRangeFilter('created_at', dateRange.startDate, dateRange.endDate);
      
      // Add status filter if provided
      if (status) {
        searchCriteria += `&searchCriteria[filter_groups][2][filters][0][field]=status&` +
                          `searchCriteria[filter_groups][2][filters][0][value]=${encodeURIComponent(status)}&` +
                          `searchCriteria[filter_groups][2][filters][0][condition_type]=eq`;
      }
      
      // Fetch all orders using the helper function
      const allOrders = await fetchAllPages('/orders', searchCriteria);
      
      // Calculate total revenue
      let totalRevenue = 0;
      let totalTax = 0;
      let orderCount = 0;
      
      if (allOrders && Array.isArray(allOrders)) {
        orderCount = allOrders.length;
        
        allOrders.forEach(order => {
          // Use grand_total which includes tax, shipping, etc.
          totalRevenue += parseFloat(order.grand_total || 0);
          
          // Track tax separately
          totalTax += parseFloat(order.tax_amount || 0);
        });
      }
      
      // Adjust revenue if tax should be excluded
      const revenueWithoutTax = totalRevenue - totalTax;
      const finalRevenue = include_tax ? totalRevenue : revenueWithoutTax;
      
      // Format the response
      const result = {
        query: {
          date_range: dateRange.description,
          status: status || 'All',
          include_tax: include_tax,
          period: {
            start_date: format(dateRange.startDate, 'yyyy-MM-dd'),
            end_date: format(dateRange.endDate, 'yyyy-MM-dd')
          }
        },
        result: {
          revenue: parseFloat(finalRevenue.toFixed(2)),
          currency: 'USD', // This should be dynamically determined from the store configuration
          order_count: orderCount,
          average_order_value: orderCount > 0 ? parseFloat((finalRevenue / orderCount).toFixed(2)) : 0,
          tax_amount: parseFloat(totalTax.toFixed(2))
        }
      };
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching revenue: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get orders filtered
server.tool(
  "get_orders_filtered",
  "Get all orders filtered by date range, status, and/or SKUs. Returns full order information including order items and total count. If SKUs are provided, first queries order items to find matching orders, then fetches those orders.",
  {
    date_range: z.string().describe("Date range expression. PREFER relative expressions: 'this year' (current year), 'last year' (previous year), 'YTD' (year to date), 'this month', 'last month', 'today', 'yesterday', 'last week'. Only use specific date ranges like '2024-01-01 to 2024-12-31' if relative expressions don't work. IMPORTANT: Use 'this year' for current year and 'last year' for previous year - do NOT hardcode years."),
    status: z.string().optional().describe("Filter by order status (e.g., 'processing', 'complete', 'pending')"),
    skus: z.union([z.string(), z.array(z.string())]).optional().describe("SKU or array of SKUs to filter orders. If provided, returns only orders that contain at least one product with these SKUs. Can be a single SKU string, comma-separated string, or array of SKUs.")
  },
  async ({ date_range, status, skus }) => {
    try {
      // Parse the date range expression
      const dateRange = parseDateExpression(date_range);
      
      // Build the search criteria for the date range (applies to orders, not order items)
      let searchCriteria = buildDateRangeFilter('created_at', dateRange.startDate, dateRange.endDate);
      
      // Track filter group index for adding additional filters
      let filterGroupIndex = 2; // Date range uses filter groups 0 and 1
      
      // If SKUs are provided, we need to:
      // 1. First get orders within the date range (and status if provided)
      // 2. Then filter order items by SKU AND by those order IDs
      // 3. Filter the orders we already have in JavaScript to only include matching order IDs
      let allOrders = null;
      if (skus) {
        // Normalize SKUs to array
        let skuArray = [];
        if (Array.isArray(skus)) {
          skuArray = skus;
        } else if (typeof skus === 'string') {
          // Handle comma-separated string or single value
          skuArray = skus.split(',').map(sku => sku.trim()).filter(sku => sku.length > 0);
        }
        
        if (skuArray.length > 0) {
          // Step 1: Get orders within the date range (and status if provided)
          let dateRangeSearchCriteria = buildDateRangeFilter('created_at', dateRange.startDate, dateRange.endDate);
          
          // Add status filter if provided
          if (status) {
            dateRangeSearchCriteria += `&searchCriteria[filter_groups][2][filters][0][field]=status&` +
                                      `searchCriteria[filter_groups][2][filters][0][value]=${encodeURIComponent(status)}&` +
                                      `searchCriteria[filter_groups][2][filters][0][condition_type]=eq`;
          }
          
          // Fetch orders within date range (and status)
          allOrders = await fetchAllPages('/orders', dateRangeSearchCriteria);
          
          if (!allOrders || allOrders.length === 0) {
            // No orders in the date range, return empty result
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    query: {
                      date_range: dateRange.description,
                      status: status || 'All',
                      skus: skuArray,
                      period: {
                        start_date: format(dateRange.startDate, 'yyyy-MM-dd'),
                        end_date: format(dateRange.endDate, 'yyyy-MM-dd')
                      }
                    },
                    orders: [],
                    total_count: 0,
                    message: 'No orders found in the specified date range'
                  }, null, 2)
                }
              ]
            };
          }
          
          // Extract order IDs from orders in the date range
          const dateRangeOrderIds = allOrders.map(order => order.entity_id).filter(id => id !== null && id !== undefined);
          
          // Step 2: Build search criteria for order items - filter by SKU AND by order_id (from date range)
          const skuValue = skuArray.join(',');
          const orderIdValue = dateRangeOrderIds.join(',');
          
          // Build search criteria for order items: SKU filter AND order_id filter
          const orderItemsSearchCriteria = `searchCriteria[filter_groups][0][filters][0][field]=sku&` +
                                          `searchCriteria[filter_groups][0][filters][0][value]=${encodeURIComponent(skuValue)}&` +
                                          `searchCriteria[filter_groups][0][filters][0][condition_type]=in&` +
                                          `searchCriteria[filter_groups][1][filters][0][field]=order_id&` +
                                          `searchCriteria[filter_groups][1][filters][0][value]=${encodeURIComponent(orderIdValue)}&` +
                                          `searchCriteria[filter_groups][1][filters][0][condition_type]=in`;
          
          // Fetch order items matching the SKUs AND within the date range (via order_id filter)
          const orderItems = await fetchAllPages('/orders/items', orderItemsSearchCriteria);
          
          // Extract unique order IDs from the order items
          let matchingOrderIds = new Set();
          if (orderItems && Array.isArray(orderItems) && orderItems.length > 0) {
            orderItems.forEach(item => {
              if (item.order_id !== null && item.order_id !== undefined) {
                matchingOrderIds.add(item.order_id);
              }
            });
          }
          
          if (matchingOrderIds.size === 0) {
            // No orders found with these SKUs in the date range, return empty result
            return {
              content: [
                {
                  type: "text",
                  text: JSON.stringify({
                    query: {
                      date_range: dateRange.description,
                      status: status || 'All',
                      skus: skuArray,
                      period: {
                        start_date: format(dateRange.startDate, 'yyyy-MM-dd'),
                        end_date: format(dateRange.endDate, 'yyyy-MM-dd')
                      }
                    },
                    orders: [],
                    total_count: 0,
                    message: 'No orders found containing the specified SKUs in the date range'
                  }, null, 2)
                }
              ]
            };
          }
          
          // Step 3: Filter the orders we already have to only include those matching the order IDs from order items
          allOrders = allOrders.filter(order => matchingOrderIds.has(order.entity_id));
        }
      } else {
        // No SKUs provided, just fetch orders with date range and status filters
        // Add status filter if provided
        if (status) {
          searchCriteria += `&searchCriteria[filter_groups][${filterGroupIndex}][filters][0][field]=status&` +
                            `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][value]=${encodeURIComponent(status)}&` +
                            `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][condition_type]=eq`;
        }
        
        // Fetch all orders using the helper function
        allOrders = await fetchAllPages('/orders', searchCriteria);
      }
      
      // Get total count from the length of the orders array
      const totalCount = allOrders ? allOrders.length : 0;
      
      // Filter orders to include only the configured fields
      const filteredOrders = allOrders 
        ? allOrders.map(order => ordersHelper.filterOrderFields(order))
        : [];
      
      // Format the response
      const result = {
        query: {
          date_range: dateRange.description,
          status: status || 'All',
          skus: skus ? (Array.isArray(skus) ? skus : (typeof skus === 'string' ? skus.split(',').map(s => s.trim()) : [skus])) : 'All products',
          period: {
            start_date: format(dateRange.startDate, 'yyyy-MM-dd'),
            end_date: format(dateRange.endDate, 'yyyy-MM-dd')
          }
        },
        orders: filteredOrders,
        total_count: totalCount
      };
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching filtered orders: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get product sales
server.tool(
  "get_product_sales",
  "Get statistics about the quantity of products sold in a given date range or by SKUs",
  {
    date_range: z.string().optional().describe("Date range expression. PREFER relative expressions: 'this year' (current year), 'last year' (previous year), 'YTD' (year to date), 'this month', 'last month', 'today', 'yesterday', 'last week'. Only use specific date ranges like '2024-01-01 to 2024-12-31' if relative expressions don't work. IMPORTANT: Use 'this year' for current year and 'last year' for previous year - do NOT hardcode years. Either date_range or skus must be provided."),
    skus: z.union([z.string(), z.array(z.string())]).optional().describe("SKU or array of SKUs to filter product sales. If provided, returns sales statistics only for these SKUs. Can be a single SKU string, comma-separated string, or array of SKUs. Either date_range or skus must be provided."),
    status: z.string().optional().describe("Filter by order status (e.g., 'processing', 'complete', 'pending')"),
    country: z.string().optional().describe("Filter by country code (e.g., 'US', 'NL', 'GB') or country name (e.g., 'United States', 'The Netherlands', 'United Kingdom')")
  },
  async ({ date_range, skus, status, country }) => {
    try {
      // Validate that at least one of date_range or skus is provided
      if (!date_range && !skus) {
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify({ error: "Either date_range or skus parameter must be provided" }, null, 2)
            }
          ],
          isError: true
        };
      }

      // Normalize skus to array
      let skusArray = null;
      if (skus) {
        if (typeof skus === 'string') {
          // Handle comma-separated string or single SKU
          skusArray = skus.includes(',') ? skus.split(',').map(s => s.trim()) : [skus.trim()];
        } else if (Array.isArray(skus)) {
          skusArray = skus;
        }
        // Convert to Set for faster lookup
        skusArray = new Set(skusArray.map(s => s.toUpperCase()));
      }

      // Build the search criteria
      let searchCriteria = '';
      let filterGroupIndex = 0;
      
      // Add date range filter if provided
      if (date_range) {
        const dateRange = parseDateExpression(date_range);
        searchCriteria = buildDateRangeFilter('created_at', dateRange.startDate, dateRange.endDate);
        filterGroupIndex = 2; // Date range uses filter groups 0 and 1
      }
      
      // Add status filter if provided
      if (status) {
        if (searchCriteria) {
          searchCriteria += '&';
        }
        searchCriteria += `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][field]=status&` +
                          `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][value]=${encodeURIComponent(status)}&` +
                          `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][condition_type]=eq`;
      }
      
      // Fetch all orders using the helper function
      const allOrders = await fetchAllPages('/orders', searchCriteria);
      
      // Filter orders by country if provided
      let filteredOrders = allOrders;
      if (country) {
        // Normalize country input
        const normalizedCountry = normalizeCountry(country);
        
        // Filter orders by country
        filteredOrders = filteredOrders.filter(order => {
          // Check billing address country
          const billingCountry = order.billing_address?.country_id;
          
          // Check shipping address country
          const shippingCountry = order.extension_attributes?.shipping_assignments?.[0]?.shipping?.address?.country_id;
          
          // Match if either billing or shipping country matches
          return normalizedCountry.includes(billingCountry) || normalizedCountry.includes(shippingCountry);
        });
      }
      
      // Calculate statistics
      let totalOrders = 0;
      let totalOrderItems = 0;
      let totalProductQuantity = 0;
      let totalRevenue = 0;
      let productCounts = {};
      const processedOrderIds = new Set(); // Track which orders contributed to stats
      
      // Process each order
      filteredOrders.forEach(order => {
        let orderHasRelevantItems = false;
        let orderRevenue = 0;
        let orderItemCount = 0;
        
        // Process order items
        if (order.items && Array.isArray(order.items)) {
          // Process each item
          order.items.forEach(item => {
            const itemSku = item.sku;
            
            // If SKUs filter is provided, only process matching items
            if (skusArray && !skusArray.has(itemSku?.toUpperCase())) {
              return; // Skip this item
            }
            
            // This item is relevant
            orderHasRelevantItems = true;
            const quantity = parseFloat(item.qty_ordered || 0);
            const itemRevenue = parseFloat(item.row_total || 0);
            
            totalProductQuantity += quantity;
            orderItemCount++;
            orderRevenue += itemRevenue;
            
            // Track product counts by SKU
            if (itemSku) {
              if (!productCounts[itemSku]) {
                productCounts[itemSku] = {
                  name: item.name,
                  quantity: 0,
                  revenue: 0
                };
              }
              productCounts[itemSku].quantity += quantity;
              productCounts[itemSku].revenue += itemRevenue;
            }
          });
        }
        
        // If this order has relevant items, count it
        if (orderHasRelevantItems) {
          if (!processedOrderIds.has(order.entity_id)) {
            totalOrders++;
            processedOrderIds.add(order.entity_id);
          }
          totalOrderItems += orderItemCount;
          totalRevenue += orderRevenue;
        }
      });
      
      // Convert product counts to array and sort by quantity
      const topProducts = Object.entries(productCounts)
        .map(([sku, data]) => ({
          sku,
          name: data.name,
          quantity: data.quantity,
          revenue: data.revenue
        }))
        .sort((a, b) => b.quantity - a.quantity);
      
      // If SKUs filter is provided, return all matching products (not just top 10)
      // Otherwise, return top 10
      const productsToReturn = skusArray ? topProducts : topProducts.slice(0, 10);
      
      // Format the response
      const result = {
        query: {
          date_range: date_range ? parseDateExpression(date_range).description : 'All time',
          skus: skus ? (Array.isArray(skus) ? skus : [skus]) : 'All products',
          status: status || 'All',
          country: country || 'All',
          period: date_range ? {
            start_date: format(parseDateExpression(date_range).startDate, 'yyyy-MM-dd'),
            end_date: format(parseDateExpression(date_range).endDate, 'yyyy-MM-dd')
          } : null
        },
        result: {
          total_orders: totalOrders,
          total_order_items: totalOrderItems,
          total_product_quantity: totalProductQuantity,
          average_products_per_order: totalOrders > 0 ? parseFloat((totalProductQuantity / totalOrders).toFixed(2)) : 0,
          total_revenue: parseFloat(totalRevenue.toFixed(2)),
          average_revenue_per_product: totalProductQuantity > 0 ? parseFloat((totalRevenue / totalProductQuantity).toFixed(2)) : 0,
          top_products: productsToReturn
        }
      };
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching product sales: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get products by filters (created at, updated_at, status, etc.) 
server.tool(
  "get_products_filtered",
  "Get product filtered by creation date, status, updated at, attributes, etc. Can filter by date range (for products created/updated in that period) or by SKUs (to get specific products).",
  {
    date_range: z.string().optional().describe("Date range expression for filtering products by creation date. PREFER relative expressions: 'this year' (current year), 'last year' (previous year), 'YTD' (year to date), 'this month', 'last month', 'today', 'yesterday', 'last week'. Only use specific date ranges like '2024-01-01 to 2024-12-31' if relative expressions don't work. IMPORTANT: Use 'this year' for current year and 'last year' for previous year - do NOT hardcode years."),
    skus: z.union([z.string(), z.array(z.string())]).optional().describe("SKU or array of SKUs to filter products. If provided, returns only products matching these SKUs. Can be a single SKU string, comma-separated string, or array of SKUs."),
    page_size: z.number().optional().describe("Number of results per page (default: 10)"),
    current_page: z.number().optional().describe("Page number (default: 1)"),
    sort_field: z.string().optional().describe("Field to sort by (default: entity_id)"),
    sort_direction: z.string().optional().describe("Sort direction (ASC or DESC, default: DESC)")
  },
  async ({ date_range, skus, page_size = 10, current_page = 1, sort_field = 'entity_id', sort_direction = 'DESC' }) => {
    try {
      // If no filters, return error (at least one filter is required)
      if (!date_range && !skus) {
        return {
          content: [
            {
              type: "text",
              text: `Error: At least one filter (date_range or skus) must be provided.`
            }
          ],
          isError: true
        };
      }
      
      let filterGroups = [];
      let filterGroupIndex = 0;
      
      // Handle SKU filtering
      if (skus) {
        // Normalize SKUs to array
        let skuArray = [];
        if (Array.isArray(skus)) {
          skuArray = skus;
        } else if (typeof skus === 'string') {
          // Handle comma-separated string or single value
          skuArray = skus.split(',').map(sku => sku.trim()).filter(sku => sku.length > 0);
        }
        
        if (skuArray.length > 0) {
          // Join SKUs with comma for "in" condition
          const skuValue = skuArray.join(',');
          filterGroups.push(`searchCriteria[filter_groups][${filterGroupIndex}][filters][0][field]=sku&` +
                           `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][value]=${encodeURIComponent(skuValue)}&` +
                           `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][condition_type]=in`);
          filterGroupIndex++;
        }
      }
      
      // Handle date range filtering (for created_at)
      if (date_range) {
        const dateRange = parseDateExpression(date_range);
        const formattedStartDate = formatDateForMagento(dateRange.startDate);
        const formattedEndDate = formatDateForMagento(dateRange.endDate);
        
        // Add start date filter (gteq)
        filterGroups.push(`searchCriteria[filter_groups][${filterGroupIndex}][filters][0][field]=created_at&` +
                         `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][value]=${encodeURIComponent(formattedStartDate)}&` +
                         `searchCriteria[filter_groups][${filterGroupIndex}][filters][0][condition_type]=gteq`);
        
        // Add end date filter (lteq) in the same filter group
        filterGroups.push(`searchCriteria[filter_groups][${filterGroupIndex}][filters][1][field]=created_at&` +
                         `searchCriteria[filter_groups][${filterGroupIndex}][filters][1][value]=${encodeURIComponent(formattedEndDate)}&` +
                         `searchCriteria[filter_groups][${filterGroupIndex}][filters][1][condition_type]=lteq`);
        filterGroupIndex++;
      }
      
      // Build complete search criteria
      let searchCriteria = filterGroups.join('&');
      
      // Add pagination and sorting
      searchCriteria += `&searchCriteria[pageSize]=${page_size}&` +
                       `searchCriteria[currentPage]=${current_page}&` +
                       `searchCriteria[sortOrders][0][field]=${encodeURIComponent(sort_field)}&` +
                       `searchCriteria[sortOrders][0][direction]=${encodeURIComponent(sort_direction)}`;
      
      const productData = await callMagentoApi(`/products?${searchCriteria}`);
      const formattedResults = formatSearchResults(productData);
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(formattedResults, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching filtered products: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get revenue by country
server.tool(
  "get_revenue_by_country",
  "Get revenue filtered by country for a given date range",
  {
    date_range: z.string().describe("Date range expression. PREFER relative expressions: 'this year' (current year), 'last year' (previous year), 'YTD' (year to date), 'this month', 'last month', 'today', 'yesterday', 'last week'. Only use specific date ranges like '2024-01-01 to 2024-12-31' if relative expressions don't work. IMPORTANT: Use 'this year' for current year and 'last year' for previous year - do NOT hardcode years."),
    country: z.string().describe("Country code (e.g., 'US', 'NL', 'GB') or country name (e.g., 'United States', 'The Netherlands', 'United Kingdom')"),
    status: z.string().optional().describe("Filter by order status (e.g., 'processing', 'complete', 'pending')"),
    include_tax: z.boolean().optional().describe("Whether to include tax in the revenue calculation (default: true)")
  },
  async ({ date_range, country, status, include_tax = true }) => {
    try {
      // Parse the date range expression
      const dateRange = parseDateExpression(date_range);
      
      // Normalize country input (handle both country codes and names)
      const normalizedCountry = normalizeCountry(country);
      
      // Build the search criteria for the date range
      let searchCriteria = buildDateRangeFilter('created_at', dateRange.startDate, dateRange.endDate);
      
      // Add status filter if provided
      if (status) {
        searchCriteria += `&searchCriteria[filter_groups][2][filters][0][field]=status&` +
                          `searchCriteria[filter_groups][2][filters][0][value]=${encodeURIComponent(status)}&` +
                          `searchCriteria[filter_groups][2][filters][0][condition_type]=eq`;
      }
      
      // Fetch all orders using the helper function
      const allOrders = await fetchAllPages('/orders', searchCriteria);
      
      // Filter orders by country and calculate revenue
      let totalRevenue = 0;
      let totalTax = 0;
      let orderCount = 0;
      let filteredOrders = [];
      
      if (allOrders && Array.isArray(allOrders)) {
        // Filter orders by country
        filteredOrders = allOrders.filter(order => {
          // Check billing address country
          const billingCountry = order.billing_address?.country_id;
          
          // Check shipping address country
          const shippingCountry = order.extension_attributes?.shipping_assignments?.[0]?.shipping?.address?.country_id;
          
          // Match if either billing or shipping country matches
          return normalizedCountry.includes(billingCountry) || normalizedCountry.includes(shippingCountry);
        });
        
        orderCount = filteredOrders.length;
        
        // Calculate revenue for filtered orders
        filteredOrders.forEach(order => {
          // Use grand_total which includes tax, shipping, etc.
          totalRevenue += parseFloat(order.grand_total || 0);
          
          // Track tax separately
          totalTax += parseFloat(order.tax_amount || 0);
        });
      }
      
      // Adjust revenue if tax should be excluded
      const revenueWithoutTax = totalRevenue - totalTax;
      const finalRevenue = include_tax ? totalRevenue : revenueWithoutTax;
      
      // Format the response
      const result = {
        query: {
          date_range: dateRange.description,
          country: country,
          normalized_country: normalizedCountry.join(', '),
          status: status || 'All',
          include_tax: include_tax,
          period: {
            start_date: format(dateRange.startDate, 'yyyy-MM-dd'),
            end_date: format(dateRange.endDate, 'yyyy-MM-dd')
          }
        },
        result: {
          revenue: parseFloat(finalRevenue.toFixed(2)),
          currency: 'USD', // This should be dynamically determined from the store configuration
          order_count: orderCount,
          average_order_value: orderCount > 0 ? parseFloat((finalRevenue / orderCount).toFixed(2)) : 0,
          tax_amount: parseFloat(totalTax.toFixed(2))
        }
      };
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching revenue by country: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Tool: Get customer ordered products by email
server.tool(
  "get_customer_ordered_products_by_email",
  "Get all ordered products for a customer by email address",
  {
    email: z.string().email().describe("The email address of the customer")
  },
  async ({ email }) => {
    try {
      // Step 1: Find the customer by email
      const searchCriteria = `searchCriteria[filter_groups][0][filters][0][field]=email&` +
                            `searchCriteria[filter_groups][0][filters][0][value]=${encodeURIComponent(email)}&` +
                            `searchCriteria[filter_groups][0][filters][0][condition_type]=eq`;
      
      const customersData = await callMagentoApi(`/customers/search?${searchCriteria}`);
      
      if (!customersData.items || customersData.items.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No customer found with email: ${email}`
            }
          ]
        };
      }
      
      const customer = customersData.items[0];
      
      // Step 2: Get the customer's orders
      const orderSearchCriteria = `searchCriteria[filter_groups][0][filters][0][field]=customer_email&` +
                                 `searchCriteria[filter_groups][0][filters][0][value]=${encodeURIComponent(email)}&` +
                                 `searchCriteria[filter_groups][0][filters][0][condition_type]=eq`;
      
      // Fetch all orders for the customer using the helper function
      const allCustomerOrders = await fetchAllPages('/orders', orderSearchCriteria);
      
      if (!allCustomerOrders || allCustomerOrders.length === 0) {
        return {
          content: [
            {
              type: "text",
              text: `No orders found for customer with email: ${email}`
            }
          ]
        };
      }
      
      // Step 3: Extract and format the ordered products
      const orderedProducts = [];
      const productSkus = new Set();
      
      // First, collect all unique product SKUs from all orders
      allCustomerOrders.forEach(order => {
        if (order.items && Array.isArray(order.items)) {
          order.items.forEach(item => {
            if (item.sku) {
              productSkus.add(item.sku);
            }
          });
        }
      });
      
      // Get detailed product information for each SKU
      const productPromises = Array.from(productSkus).map(sku => 
        callMagentoApi(`/products/${sku}`)
          .then(product => formatProduct(product))
          .catch(err => ({ sku, error: err.message }))
      );
      
      const productDetails = await Promise.all(productPromises);
      
      // Create a map of SKU to product details for easy lookup
      const productMap = {};
      productDetails.forEach(product => {
        if (product.sku) {
          productMap[product.sku] = product;
        }
      });
      
      // Format the result with order information and product details
      const result = {
        customer: {
          id: customer.id,
          email: customer.email,
          firstname: customer.firstname,
          lastname: customer.lastname
        },
        orders: allCustomerOrders.map(order => ({
          order_id: order.entity_id,
          increment_id: order.increment_id,
          created_at: order.created_at,
          status: order.status,
          total: order.grand_total,
          items: order.items.map(item => {
            const productDetail = productMap[item.sku] || {};
            return {
              sku: item.sku,
              name: item.name,
              price: item.price,
              qty_ordered: item.qty_ordered,
              product_details: productDetail
            };
          })
        }))
      };
      
      return {
        content: [
          {
            type: "text",
            text: JSON.stringify(result, null, 2)
          }
        ]
      };
    } catch (error) {
      return {
        content: [
          {
            type: "text",
            text: `Error fetching customer ordered products: ${error.message}`
          }
        ],
        isError: true
      };
    }
  }
);

// Start the MCP server with stdio transport
async function main() {
  try {
    console.error('Starting Magento MCP Server...');
    const transport = new StdioServerTransport();
    await server.connect(transport);
    console.error('Magento MCP Server running on stdio');
  } catch (error) {
    console.error('Error starting MCP server:', error);
    process.exit(1);
  }
}

main().catch(console.error);
