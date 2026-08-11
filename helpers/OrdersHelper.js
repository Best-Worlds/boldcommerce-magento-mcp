/**
 * Orders Helper Class
 * Provides helper methods for filtering and processing order data
 * Exported as a singleton instance (Node.js module caching ensures single instance)
 */

class OrdersHelper {
  constructor() {
    // Configuration for order and order item fields (configurable via .env)
    this.ORDER_FIELDS = process.env.ORDER_FIELDS 
      ? process.env.ORDER_FIELDS.split(',').map(f => f.trim())
      : [
          'entity_id',
          'increment_id',
          'created_at',
          'updated_at',
          'status',
          'grand_total',
          'store_id',
          'discount_amount',
          'shipping_amount',
          'tax_amount',
          'total_paid',
          'customer_id',
          'customer_email',
          'customer_firstname',
          'customer_lastname',
          'total_item_count'
        ];

    this.ORDER_ITEM_FIELDS = process.env.ORDER_ITEM_FIELDS
      ? process.env.ORDER_ITEM_FIELDS.split(',').map(f => f.trim())
      : [
          'product_type',
          'product_options',
          'sku',
          'name',
          'qty_ordered',
          'price',
          'row_total',
          'free_shipping'
        ];
  }

  /**
   * Filter order item fields based on configured ORDER_ITEM_FIELDS
   * @param {Object} item - Order item object
   * @returns {Object|null} - Filtered order item object or null if item is invalid
   */
  filterOrderItemFields(item) {
    if (!item) return null;
    
    const filtered = {};
    
    this.ORDER_ITEM_FIELDS.forEach(field => {
      // Handle special cases for fields that might be in different locations
      if (field === 'product_options') {
        // product_options might be in extension_attributes or directly on item
        if (item.extension_attributes && item.extension_attributes.product_options) {
          filtered[field] = item.extension_attributes.product_options;
        } else if (item.product_options) {
          filtered[field] = item.product_options;
        }
      } else if (item.hasOwnProperty(field)) {
        filtered[field] = item[field];
      }
    });
    
    return filtered;
  }

  /**
   * Filter order fields based on configured ORDER_FIELDS
   * @param {Object} order - Order object
   * @returns {Object|null} - Filtered order object or null if order is invalid
   */
  filterOrderFields(order) {
    if (!order) return null;
    
    const filtered = {};
    
    this.ORDER_FIELDS.forEach(field => {
      // Handle special cases for fields that might be in different locations
      if (field === 'customer_firstname') {
        // Get from billing_address if available
        if (order.billing_address && order.billing_address.firstname) {
          filtered[field] = order.billing_address.firstname;
        } else if (order.extension_attributes && 
                   order.extension_attributes.shipping_assignments && 
                   order.extension_attributes.shipping_assignments[0] &&
                   order.extension_attributes.shipping_assignments[0].shipping &&
                   order.extension_attributes.shipping_assignments[0].shipping.address &&
                   order.extension_attributes.shipping_assignments[0].shipping.address.firstname) {
          filtered[field] = order.extension_attributes.shipping_assignments[0].shipping.address.firstname;
        }
      } else if (field === 'customer_lastname') {
        // Get from billing_address if available
        if (order.billing_address && order.billing_address.lastname) {
          filtered[field] = order.billing_address.lastname;
        } else if (order.extension_attributes && 
                   order.extension_attributes.shipping_assignments && 
                   order.extension_attributes.shipping_assignments[0] &&
                   order.extension_attributes.shipping_assignments[0].shipping &&
                   order.extension_attributes.shipping_assignments[0].shipping.address &&
                   order.extension_attributes.shipping_assignments[0].shipping.address.lastname) {
          filtered[field] = order.extension_attributes.shipping_assignments[0].shipping.address.lastname;
        }
      } else if (field === 'shipping_method') {
        // shipping_method is actually shipping_description in the API
        if (order.shipping_description) {
          filtered[field] = order.shipping_description;
        } else if (order.extension_attributes &&
                   order.extension_attributes.shipping_assignments &&
                   order.extension_attributes.shipping_assignments[0] &&
                   order.extension_attributes.shipping_assignments[0].shipping &&
                   order.extension_attributes.shipping_assignments[0].shipping.method) {
          filtered[field] = order.extension_attributes.shipping_assignments[0].shipping.method;
        }
      } else if (field === 'discount_description') {
        // discount_description might be in applied_rule_ids or extension_attributes
        if (order.applied_rule_ids) {
          filtered[field] = order.applied_rule_ids;
        }
      } else if (field === 'total_paid') {
        // total_paid might not exist, use grand_total - total_due if total_due exists
        if (order.total_paid !== undefined) {
          filtered[field] = order.total_paid;
        } else if (order.grand_total !== undefined && order.total_due !== undefined) {
          filtered[field] = parseFloat(order.grand_total) - parseFloat(order.total_due);
        }
      } else if (order.hasOwnProperty(field)) {
        filtered[field] = order[field];
      }
    });
    
    // Always include items array with filtered order items
    if (order.items && Array.isArray(order.items)) {
      filtered.items = order.items
        .map(item => this.filterOrderItemFields(item))
        .filter(item => item !== null);
    }
    
    return filtered;
  }
}

module.exports = new OrdersHelper();

